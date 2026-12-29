import {
  LIMITS,
  NAMESPACE_PREFIXES,
  NAMESPACES,
  SITEMAP_NAMESPACE_URI,
} from '../constants.js';
import { parseAddress, parseHostname } from './address.js';
import { escapeXml, writePage, writeRef } from './fields.js';
import { reporter } from './issues.js';
import type {
  Entries,
  FormatOptions,
  Issue,
  SharedOptions,
  SitemapEntry,
  SitemapRef,
} from './types.js';

export type * from './types.js';

// With chunks of 64 KB, enough small strings survive for V8 to double its young
// generation, and the writer peaks at 11% more memory than SitemapStream.
const CHUNK_LENGTH = 16_384;

interface Kind {
  root: string;
  namespaces: string;
  tag: string;
  write: typeof writePage;
}
const SITEMAP: Kind = {
  root: 'urlset',
  namespaces: NAMESPACE_PREFIXES.map((name) => ` ${NAMESPACES[name]}`).join(''),
  tag: 'url',
  write: writePage,
};
const INDEX: Kind = {
  root: 'sitemapindex',
  namespaces: '',
  tag: 'sitemap',
  write: writeRef,
};

function start({ root, namespaces }: Kind, options: FormatOptions): string {
  let stylesheet = '';
  if (options.xslUrl !== undefined) {
    const url = parseAddress(options.xslUrl, options.hostname);
    if (typeof url !== 'string') throw new TypeError(`xslUrl ${url.problem}`);
    stylesheet = `<?xml-stylesheet type="text/xsl" href="${escapeXml(url)}"?>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>${stylesheet}<${root} xmlns="${SITEMAP_NAMESPACE_URI}"${namespaces}>`;
}

/** Turns one entry into XML at a time, or `undefined` for one that is left out. */
function entryWriter({ tag, write }: Kind, options: FormatOptions) {
  const { hostname } = options;
  const report = reporter(options);
  const own = hostname === undefined ? undefined : parseHostname(hostname);
  const otherHosts = new Set<string>();
  let news = 0;

  return (given: SitemapEntry | SitemapRef): string | undefined => {
    const entry = typeof given === 'string' ? { url: given } : (given ?? {});
    const url = typeof entry.url === 'string' ? entry.url : undefined;
    const tell = (effect: Issue['effect'], path: string, message: string) =>
      report({ effect, path, message, ...(url !== undefined && { url }) });

    const address = parseAddress(url, hostname);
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

    const rest = write(entry, hostname);
    for (const { effect, path, message } of rest.notes) {
      tell(effect, path.slice(1), message);
    }
    if (
      rest.xml.includes('<news:news>') &&
      ++news === LIMITS.MAX_NEWS_PER_SITEMAP + 1
    ) {
      tell(
        'warning',
        'news',
        `is past the ${LIMITS.MAX_NEWS_PER_SITEMAP} news entries that Google reads in one sitemap`
      );
    }
    return `<${tag}><loc>${escapeXml(address)}</loc>${rest.xml}</${tag}>`;
  };
}

async function* format(
  kind: Kind,
  entries:
    | Iterable<SitemapEntry | SitemapRef>
    | AsyncIterable<SitemapEntry | SitemapRef>,
  options: FormatOptions
): AsyncGenerator<string> {
  options.signal?.throwIfAborted();
  if (typeof entries === 'string') {
    throw new TypeError('Pass a list of addresses, not a string');
  }
  const write = entryWriter(kind, options);
  const encoder = new TextEncoder();
  let bytes = 0;
  const measured = (chunk: string): string => {
    bytes += encoder.encode(chunk).length;
    if (bytes > LIMITS.MAX_SITEMAP_BYTES) {
      throw new RangeError(
        `A <${kind.root}> holds ${LIMITS.MAX_SITEMAP_BYTES} bytes at most`
      );
    }
    return chunk;
  };

  let text = start(kind, options);
  let written = 0;
  let dropped = 0;
  for await (const entry of entries) {
    options.signal?.throwIfAborted();
    const xml = write(entry);
    if (xml === undefined) {
      dropped++;
      continue;
    }
    if (++written > LIMITS.MAX_SITEMAP_ITEM_LIMIT) {
      throw new RangeError(
        `A <${kind.root}> holds ${LIMITS.MAX_SITEMAP_ITEM_LIMIT} entries at most`
      );
    }
    text += xml;
    if (text.length >= CHUNK_LENGTH) {
      yield measured(text);
      text = '';
    }
  }
  if (dropped > 0 && written === 0) {
    throw new TypeError(`No entry is usable. All ${dropped} were left out`);
  }
  yield measured(`${text}</${kind.root}>`);
}

/** One sitemap as chunks of XML. Without `hostname`, every URL must be absolute. */
export function formatSitemap(
  entries: Entries,
  options: FormatOptions = {}
): AsyncIterable<string> {
  return format(SITEMAP, entries, options);
}

/** An index as chunks of XML. A string is the address of a sitemap. Rejects with a `RangeError` past 50,000 sitemaps. */
export function formatIndex(
  sitemaps: (
    Iterable<string | SitemapRef> | AsyncIterable<string | SitemapRef>
  ) &
    object,
  options: FormatOptions = {}
): AsyncIterable<string> {
  return format(INDEX, sitemaps, options);
}

/** The whole sitemap as a string. Rejects with a `RangeError` past 50,000 entries or 50 MB. */
export async function renderSitemap({
  entries,
  ...options
}: SharedOptions & {
  entries: Entries | (() => Entries | Promise<Entries>);
  signal?: AbortSignal;
}): Promise<string> {
  options.signal?.throwIfAborted();
  const list = typeof entries === 'function' ? await entries() : entries;
  const chunks: string[] = [];
  for await (const chunk of formatSitemap(list, options)) chunks.push(chunk);
  return chunks.join('');
}

export { readIndex, readLines, readSet, readSitemap } from './read.js';
