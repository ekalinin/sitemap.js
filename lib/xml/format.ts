import {
  LIMITS,
  NAMESPACE_PREFIXES,
  NAMESPACES,
  SITEMAP_NAMESPACE_URI,
} from '../constants.js';
import { parseAddress, parseHostname } from './address.js';
import { byteLength } from './bytes.js';
import { Cursor, type List } from './cursor.js';
import {
  escapeXml,
  writePage,
  writeRef,
  type NamespacePrefix,
} from './fields.js';
import { reporter } from './issues.js';
import type {
  FormatOptions,
  Issue,
  SitemapEntry,
  SitemapRef,
} from './types.js';

// With chunks of 64 KB, enough small strings survive for V8 to double its young
// generation, and the writer peaks at 11% more memory than SitemapStream.
const CHUNK_LENGTH = 16_384;

interface Kind {
  root: string;
  tag: string;
  write: typeof writePage;
}
export const SITEMAP: Kind = {
  root: 'urlset',
  tag: 'url',
  write: writePage,
};
export const INDEX: Kind = {
  root: 'sitemapindex',
  tag: 'sitemap',
  write: writeRef,
};

type Entry = SitemapEntry | SitemapRef;
interface Rendered {
  url: string;
  content: string;
  lastmod: string | undefined;
  prefixes: readonly NamespacePrefix[];
}

export interface Output {
  /** Starts another document when one is full. Without this, that fails. */
  isSplit?: boolean;
  /** What an error calls the document. */
  name?: string;
  maxEntries?: number;
  maxBytes?: number;
  /** There is no document without entries, or if no entry is usable. By default, one is empty and the other fails. */
  nothingIf?: { empty?: boolean; unusable?: boolean };
}

const declare = (prefixes: readonly NamespacePrefix[]): string =>
  prefixes.length === 0
    ? ''
    : NAMESPACE_PREFIXES.filter((name) => prefixes.includes(name))
        .map((name) => ` ${NAMESPACES[name]}`)
        .join('');

function rootOf(
  { root }: Kind,
  options: FormatOptions
): (prefixes: readonly NamespacePrefix[]) => string {
  let stylesheet = '';
  if (options.xslUrl !== undefined) {
    const url = parseAddress(options.xslUrl, options.hostname);
    if (typeof url !== 'string') throw new TypeError(`xslUrl ${url.problem}`);
    stylesheet = `<?xml-stylesheet type="text/xsl" href="${escapeXml(url)}"?>`;
  }
  return (prefixes) =>
    `<?xml version="1.0" encoding="UTF-8"?>${stylesheet}<${root} xmlns="${SITEMAP_NAMESPACE_URI}"${declare(prefixes)}>`;
}

/**
 * Turns one entry into XML at a time, or `undefined` for one that is left out.
 * If `allowPaths` is false, `hostname` only tells which pages are on another host.
 */
export function entryWriter(
  { write }: Kind,
  hostname: string | undefined,
  report: (issue: Issue) => void
) {
  const own = hostname === undefined ? undefined : parseHostname(hostname);
  const otherHosts = new Set<string>();

  return (given: Entry, allowPaths = true): Rendered | undefined => {
    const base = allowPaths ? hostname : undefined;
    const entry = typeof given === 'string' ? { url: given } : (given ?? {});
    const url = typeof entry.url === 'string' ? entry.url : undefined;
    const tell = (effect: Issue['effect'], path: string, message: string) =>
      report({ effect, path, message, ...(url !== undefined && { url }) });

    const address = parseAddress(url, base);
    if (typeof address !== 'string') {
      tell('entry-dropped', 'url', address.problem);
      return undefined;
    }
    if (own !== undefined && !address.startsWith(`${own}/`)) {
      const { origin } = new URL(address);
      if (!otherHosts.has(origin)) {
        otherHosts.add(origin);
        tell(
          'warning',
          'url',
          `is on ${origin}, not on ${own}. Crawlers ignore it, unless the robots.txt on ${origin} lists this file`
        );
      }
    }

    const { xml, notes, prefixes } = write(entry, base);
    for (const { effect, path, message } of notes) {
      tell(effect, path.slice(1), message);
    }
    return {
      url: url as string,
      content: `<loc>${escapeXml(address)}</loc>${xml}`,
      // The first field in the table
      lastmod: /^<lastmod>([^<]*)/.exec(xml)?.[1],
      prefixes,
    };
  };
}

type Asked = ReturnType<Cursor<Entry>['next']>;

/** Writes a list as one document, or as several. It reads one entry ahead, to know whether there is another. */
export class Documents {
  /** The entries that were written or are about to be. */
  count = 0;
  /** The newest `lastmod` in the last document. */
  lastmod: string | undefined;

  private readonly cursor: Cursor<Entry>;
  private readonly root: ReturnType<typeof rootOf>;
  private readonly report: (issue: Issue) => void;
  private readonly render: ReturnType<typeof entryWriter>;
  private next: Rendered | undefined;
  private dropped = 0;
  private isNothing = false;

  constructor(
    private readonly kind: Kind,
    entries: List<Entry>,
    private readonly options: FormatOptions,
    private readonly output: Output = {}
  ) {
    this.root = rootOf(kind, options);
    this.report = reporter(options);
    this.render = entryWriter(kind, options.hostname, this.report);
    this.cursor = new Cursor(entries);
  }

  get hasMore(): boolean {
    return this.next !== undefined;
  }

  /** Reads the first entry. Returns `false` if there is nothing to write. */
  async open(): Promise<boolean> {
    const { empty = false, unusable = false } = this.output.nothingIf ?? {};
    await this.cursor.open();
    await this.advance();
    if (this.hasMore) return true;
    if (this.dropped === 0) this.isNothing = empty;
    else if (unusable) this.isNothing = true;
    else {
      throw new TypeError(
        `${this.output.name ? `${this.output.name}: ` : ''}No entry is usable. All ${this.dropped} were left out`
      );
    }
    return !this.isNothing;
  }

  /** The next document as chunks. */
  async *chunks(): AsyncGenerator<string> {
    const {
      isSplit = false,
      name = `A <${this.kind.root}>`,
      maxEntries = LIMITS.MAX_SITEMAP_ITEM_LIMIT,
      maxBytes = LIMITS.MAX_SITEMAP_BYTES,
    } = this.output;
    const tail = `</${this.kind.root}>`;
    let declared: readonly NamespacePrefix[] = [];
    let isRootOut = false;
    let text = '';
    let bytes = byteLength(this.root(declared)) + tail.length;
    let entries = 0;
    let news = 0;
    let newest = -Infinity;
    this.lastmod = undefined;
    const flush = (): string => {
      const chunk = isRootOut ? text : this.root(declared) + text;
      isRootOut = true;
      text = '';
      return chunk;
    };

    while (this.next !== undefined) {
      const { url, content, lastmod, prefixes } = this.next;
      const missing = prefixes.filter((name) => !declared.includes(name));
      const declaration = declare(missing);
      const { tag } = this.kind;
      const xml = `<${tag}${isRootOut ? declaration : ''}>${content}</${tag}>`;
      const size = byteLength(xml) + (isRootOut ? 0 : byteLength(declaration));
      const isFull = entries === maxEntries || bytes + size > maxBytes;
      if (isFull && isSplit && entries > 0) break;
      if (isFull) {
        throw new RangeError(
          isSplit
            ? `${url} alone makes a sitemap of more than ${maxBytes} bytes`
            : `${name} holds ${entries === maxEntries ? `${maxEntries} entries` : `${maxBytes} bytes`} at most`
        );
      }
      bytes += size;
      entries++;
      if (
        prefixes.includes('news') &&
        ++news === LIMITS.MAX_NEWS_PER_SITEMAP + 1
      ) {
        this.report({
          effect: 'warning',
          path: 'news',
          message: `is past the ${LIMITS.MAX_NEWS_PER_SITEMAP} news entries that Google reads in one sitemap`,
          url,
        });
      }
      if (isSplit && lastmod !== undefined) {
        const time = Date.parse(lastmod);
        if (time > newest) {
          newest = time;
          this.lastmod = lastmod;
        }
      }
      if (!isRootOut && missing.length > 0) {
        declared = [...declared, ...missing];
      }
      text += xml;
      if (text.length >= CHUNK_LENGTH) yield flush();
      const waiting = this.advance();
      if (waiting) await waiting;
    }
    yield flush() + tail;
  }

  /** Closes the source, as leaving a loop does. After an error, that error is the one to throw. */
  async close(after?: { error: unknown }): Promise<void> {
    try {
      await this.cursor.close();
    } catch (error) {
      if (!after) throw error;
    }
  }

  /** Closes the source, even if it never answers. */
  stop(): void {
    this.cursor.stop();
  }

  /** Goes to the next usable entry. Returns a promise only if the list makes it wait. */
  private advance(): Promise<void> | undefined {
    this.next = undefined;
    for (;;) {
      const asked = this.cursor.next();
      if (asked instanceof Promise) return this.wait(asked);
      if (this.take(asked)) return undefined;
    }
  }

  private async wait(asked: Asked): Promise<void> {
    let result = await asked;
    while (!this.take(result)) result = await this.cursor.next();
  }

  /** Returns `false` for an entry that is left out. */
  private take(result: Awaited<Asked>): boolean {
    if (this.cursor.isEnd(result)) return true;
    this.options.signal?.throwIfAborted();
    this.next = this.render(result.value);
    if (this.next === undefined) {
      this.dropped++;
      return false;
    }
    this.count++;
    return true;
  }
}

/** One document as chunks. */
export async function* format(
  kind: Kind,
  entries: List<Entry>,
  options: FormatOptions,
  output?: Output
): AsyncGenerator<string> {
  options.signal?.throwIfAborted();
  yield* chunksOf(new Documents(kind, entries, options, output));
}

/** The first document, and then closes the source. */
export async function* chunksOf(document: Documents): AsyncGenerator<string> {
  let failure: { error: unknown } | undefined;
  try {
    if (await document.open()) yield* document.chunks();
  } catch (error) {
    failure = { error };
    throw error;
  } finally {
    await document.close(failure);
  }
}
