import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import {
  DEFAULT_SITEMAP_ITEM_LIMIT,
  LIMITS,
  GZIP_INPUT_CHUNK_LENGTH,
} from './constants.js';
import { SitemapIndexStream } from './sitemap-index-stream.js';
import { closetag, SitemapStream } from './sitemap-stream.js';
import { ErrorLevel } from './types.js';
import type {
  RenderSitemapOptions,
  SitemapEntry,
  SitemapOptions,
  SplitSitemapOptions,
  WriteSitemapOptions,
  WrittenSitemap,
} from './types.js';
import {
  isIterable,
  validateEntries,
  validateEntry,
  validateLimit,
  validatePublicBasePath,
  validateURL,
} from './validation.js';

class SitemapRenderer extends SitemapStream {
  readonly head: string;

  constructor(options: SitemapOptions) {
    validateURL(options.hostname, 'hostname');
    super({
      hostname: options.hostname,
      level: options.level,
      logger: options.logger,
      errorHandler: options.errorHandler,
      lastmodDateOnly: options.lastmodDateOnly,
      xmlns: options.xmlns,
      xslUrl: options.xslUrl,
    });
    this.head = this.headXML();
  }

  render(entry: SitemapEntry): string {
    validateEntry(entry);
    return this.itemXML(entry);
  }

  warnOverNewsLimit(newsCount: number, sitemap: string): void {
    const max = LIMITS.MAX_NEWS_PER_SITEMAP;
    if (newsCount > max && this.level !== ErrorLevel.SILENT) {
      this.logger(
        'warn',
        `${sitemap} has ${newsCount} news entries, and Google allows at most ${max} in one sitemap. To split them, pass limit: ${max} to writeSitemap() or serveSitemap()`
      );
    }
  }
}

class SitemapSplitter {
  count = 0;
  readonly newsCounts: number[] = [];
  private source: unknown;
  private iterator?: Iterator<SitemapEntry> | AsyncIterator<SitemapEntry>;
  private pending?: { xml: string; hasNews: boolean };
  private opening?: Promise<void>;
  private closed = false;

  constructor(
    private readonly entries: RenderSitemapOptions['entries'],
    private readonly renderer: SitemapRenderer,
    private readonly limit: number
  ) {}

  get hasMore(): boolean {
    return this.pending !== undefined;
  }

  start(): void {
    this.opening = this.open();
    this.opening.catch(() => undefined);
  }

  private async open(): Promise<void> {
    const { entries } = this;
    let source: unknown = typeof entries === 'function' ? entries() : entries;
    // Some query objects are iterable and also promises for every row at once
    if (!isIterable(source)) {
      source = await source;
    }
    validateEntries(source);
    this.source = source;
    this.iterator =
      Symbol.asyncIterator in source
        ? source[Symbol.asyncIterator]()
        : source[Symbol.iterator]();
    const first = this.advance(this.iterator);
    if (this.closed) {
      this.close();
    }
    await first;
  }

  private async advance(
    iterator: NonNullable<SitemapSplitter['iterator']>
  ): Promise<void> {
    const { done, value } = await iterator.next();
    if (done) {
      this.source = undefined;
      this.pending = undefined;
      return;
    }
    const entry = await value;
    const xml = this.renderer.render(entry);
    const hasNews = typeof entry !== 'string' && Boolean(entry.news);
    this.pending = { xml, hasNews };
  }

  async *nextSitemap(): AsyncGenerator<string, void, undefined> {
    await (this.opening ??= this.open());
    const position = this.newsCounts.push(0) - 1;
    let chunk = this.renderer.head;
    let bytes = Buffer.byteLength(chunk) + closetag.length;
    for (let entries = 0; this.pending !== undefined; entries++) {
      const { xml, hasNews } = this.pending;
      bytes += Buffer.byteLength(xml);
      const full = entries === this.limit || bytes > LIMITS.MAX_SITEMAP_BYTES;
      if (full && entries > 0) {
        break;
      }
      chunk += xml;
      this.count++;
      if (hasNews) {
        this.newsCounts[position]++;
      }
      if (chunk.length >= GZIP_INPUT_CHUNK_LENGTH) {
        yield chunk;
        chunk = '';
      }
      await this.advance(this.iterator!);
    }
    yield chunk + closetag;
  }

  close(): void {
    this.closed = true;
    const release = async (): Promise<unknown> => this.iterator?.return?.();
    release().catch(() => undefined);
    // return() waits for the pending read, so it can't stop a stalled stream
    if (this.source instanceof Readable) {
      this.source.destroy();
    }
  }
}

/**
 * Renders a sitemap as a string.
 *
 * @example
 * ```typescript
 * const xml = await renderSitemap({
 *   hostname: 'https://example.com',
 *   entries: ['/', { url: '/blog', changefreq: 'daily' }],
 * });
 * ```
 *
 * @throws {RangeError} If the entries don't fit in one sitemap: more than
 * 50,000, or more than 50 MB of XML
 */
export async function renderSitemap(
  options: RenderSitemapOptions
): Promise<string> {
  const renderer = new SitemapRenderer(options);
  const splitter = new SitemapSplitter(
    options.entries,
    renderer,
    LIMITS.MAX_SITEMAP_ITEM_LIMIT
  );
  try {
    let xml = '';
    for await (const chunk of splitter.nextSitemap()) {
      xml += chunk;
    }
    if (splitter.hasMore) {
      throw new RangeError(
        `Only the first ${splitter.count} entries fit in one sitemap (at most 50,000 entries and 50 MB). Use writeSitemap() or serveSitemap(), which split automatically`
      );
    }
    renderer.warnOverNewsLimit(splitter.newsCounts[0], 'The sitemap');
    return xml;
  } finally {
    splitter.close();
  }
}

export function checkSplitOptions(options: SplitSitemapOptions): {
  renderer: SitemapRenderer;
  limit: number;
  baseURL: URL;
} {
  const { limit = DEFAULT_SITEMAP_ITEM_LIMIT, publicBasePath = './' } = options;
  const renderer = new SitemapRenderer(options);
  validateLimit(limit);
  validatePublicBasePath(publicBasePath);
  const baseURL = new URL(
    posix.normalize(`${publicBasePath}/`),
    options.hostname
  );
  return { renderer, limit, baseURL };
}

export async function writeSitemapFiles(
  options: WriteSitemapOptions,
  urlExtension = options.gzip ? '.xml.gz' : '.xml'
): Promise<{ url: string; names: string[]; count: number }> {
  const { gzip = false, signal } = options;
  const { renderer, limit } = checkSplitOptions(options);
  const { publicBasePath = './', sitemapHostname = options.hostname } = options;
  validateURL(sitemapHostname, 'sitemapHostname');
  const baseURL = new URL(
    posix.normalize(`${publicBasePath}/`),
    sitemapHostname
  );
  const dir = resolve(options.dir);
  const extension = gzip ? '.xml.gz' : '.xml';
  const toURL = (name: string): string => {
    const url = new URL(name + urlExtension, baseURL).href;
    validateURL(url, 'sitemap URL');
    return url;
  };
  const url = toURL('sitemap');

  signal?.throwIfAborted();
  let onAbort = (): void => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = (): void => reject(signal?.reason);
  });
  aborted.catch(() => undefined);
  signal?.addEventListener('abort', onAbort);

  let staging = '';
  const save = (
    xml: AsyncIterable<string> | Iterable<string>,
    name: string
  ): Promise<void> => {
    const file = createWriteStream(join(staging, name + extension));
    const saved = gzip
      ? pipeline(xml, createGzip(), file, { signal })
      : pipeline(xml, file, { signal });
    // pipeline() doesn't settle on abort while the source is still waiting
    return Promise.race([saved, aborted]);
  };

  const splitter = new SitemapSplitter(options.entries, renderer, limit);
  splitter.start();
  try {
    const parts: string[] = [];
    try {
      await mkdir(dir, { recursive: true });
      // Inside dir, so that moving the files out is a rename on one filesystem
      staging = await mkdtemp(join(dir, '.sitemap-'));
      do {
        if (parts.length === LIMITS.MAX_SITEMAPS_PER_INDEX) {
          throw new RangeError(
            `The entries need more than ${LIMITS.MAX_SITEMAPS_PER_INDEX} sitemaps, the most an index can list. Raise limit, which is ${limit}`
          );
        }
        const part = `sitemap-${parts.length}`;
        parts.push(part);
        toURL(part);
        await save(splitter.nextSitemap(), part);
      } while (splitter.hasMore);
    } finally {
      splitter.close();
    }

    if (parts.length === 1) {
      await rename(
        join(staging, parts.pop() + extension),
        join(staging, `sitemap${extension}`)
      );
    } else {
      const index = new SitemapIndexStream({
        level: options.level,
        logger: options.logger,
      });
      for (const part of parts) {
        index.write(toURL(part));
      }
      index.end();
      await save(index, 'sitemap');
    }

    splitter.newsCounts.forEach((newsCount, i) =>
      renderer.warnOverNewsLimit(newsCount, toURL(parts[i] ?? 'sitemap'))
    );

    signal?.throwIfAborted();
    const names = [...parts, 'sitemap'].map((name) => name + extension);
    for (const name of names) {
      await rename(join(staging, name), join(dir, name));
    }
    return { url, names: names.reverse(), count: splitter.count };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (staging) {
      await rm(staging, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

/**
 * Writes a sitemap to `dir`. The address to submit is always `sitemap.xml`, or
 * `sitemap.xml.gz` with `gzip`. If the entries don't fit in one file, that file
 * is an index of `sitemap-0.xml`, `sitemap-1.xml` and so on.
 *
 * Reads entries as it writes them, so memory use doesn't grow with their
 * number. When the promise resolves, every file is complete. If the entries
 * fail or `signal` aborts the run, the files already in `dir` stay as they were.
 * If moving the finished files into `dir` fails, some may already be replaced.
 *
 * @example
 * ```typescript
 * const { url } = await writeSitemap({
 *   hostname: 'https://example.com',
 *   entries: db.products.find(),
 *   dir: './public',
 * });
 * ```
 *
 * @throws {InvalidURLError} If `hostname` or `sitemapHostname` is invalid
 */
export async function writeSitemap(
  options: WriteSitemapOptions
): Promise<WrittenSitemap> {
  const { url, names, count } = await writeSitemapFiles(options);
  const dir = resolve(options.dir);
  return { url, files: names.map((name) => join(dir, name)), count };
}
