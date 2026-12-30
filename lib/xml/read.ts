import { LIMITS } from '../constants.js';
import { SitemapDocument, type Root } from './document.js';
import { reporter } from './issues.js';
import { piecesOf } from './source.js';
import type {
  ParsedUrl,
  ReadOptions,
  SharedOptions,
  SitemapEntry,
  SitemapRef,
  SitemapUrl,
  Source,
} from './types.js';

type ParsedRef = SitemapRef & { lastmod?: string };

const documentFor = (
  roots: readonly Root[],
  { maxEntries = LIMITS.MAX_SITEMAP_ITEM_LIMIT }: ReadOptions
): SitemapDocument => new SitemapDocument(roots, maxEntries);

async function* stepsOf(
  document: SitemapDocument,
  source: Source
): AsyncGenerator<() => void> {
  for await (const piece of piecesOf(source)) {
    yield () => document.write(piece);
  }
  yield () => document.end();
}

async function* entriesOf<T>(
  document: SitemapDocument,
  source: Source,
  options: ReadOptions
): AsyncGenerator<T> {
  const { onLine, maxEntries = 0, signal } = options;
  if (typeof maxEntries !== 'number' || !(maxEntries >= 0)) {
    throw new TypeError(`maxEntries must be a number, and is ${maxEntries}`);
  }
  signal?.throwIfAborted();
  const report = reporter({ ...options, skipInvalid: true });

  for await (const step of stepsOf(document, source)) {
    signal?.throwIfAborted();
    let failure: { error: unknown } | undefined;
    try {
      step();
    } catch (error) {
      failure = { error };
    }
    // The entries before an error come first, so that the size of a chunk doesn't matter
    for (const { line, entry, issues } of document.take()) {
      signal?.throwIfAborted();
      for (const issue of issues) report(issue);
      if (entry === undefined) continue;
      onLine?.(line);
      yield entry as T;
    }
    if (failure) throw failure.error;
  }
}

/** Reads a sitemap. Fails with a `TypeError` if the XML is an index or something else. */
export function readSitemap(
  source: Source,
  options: ReadOptions = {}
): AsyncIterable<ParsedUrl> {
  return entriesOf(documentFor(['urlset'], options), source, options);
}

/** Reads an index. Fails with a `TypeError` if the XML is a sitemap or something else. */
export function readIndex(
  source: Source,
  options: ReadOptions = {}
): AsyncIterable<ParsedRef> {
  return entriesOf(documentFor(['sitemapindex'], options), source, options);
}

/** Reads a sitemap or an index. Ask `isIndex` once there is an entry. */
export function readEither(
  source: Source,
  options: ReadOptions = {}
): { entries: AsyncIterable<ParsedUrl | ParsedRef>; isIndex: () => boolean } {
  const document = documentFor(['urlset', 'sitemapindex'], options);
  return {
    entries: entriesOf(document, source, options),
    isIndex: () => document.root === 'sitemapindex',
  };
}

/**
 * Reads every sitemap that an index lists, or one sitemap if `url` isn't an index.
 * `open` gets each URL and decides whether to fetch it, so the library never makes a request by itself.
 * Return `undefined` to skip one, and throw to stop. It reads one sitemap at a time, so a problem is in the last one opened.
 */
export async function* readSet(
  url: string,
  open: (url: string) => Source | undefined | Promise<Source | undefined>,
  options: ReadOptions = {}
): AsyncIterable<ParsedUrl> {
  const first = await open(url);
  if (first === undefined) return;
  const document = documentFor(['urlset', 'sitemapindex'], options);
  const isIndex = () => document.root === 'sitemapindex';
  // Read to the end before the first sitemap, so that no connection waits
  const listed: string[] = [];
  const entries = entriesOf<ParsedUrl>(document, first, {
    ...options,
    onLine: (line) => {
      if (!isIndex()) options.onLine?.(line);
    },
  });
  for await (const entry of entries) {
    if (isIndex()) listed.push(entry.url);
    else yield entry;
  }
  for (const one of listed) {
    options.signal?.throwIfAborted();
    const source = await open(one);
    if (source !== undefined) yield* readSitemap(source, options);
  }
}

async function* linesOf(source: Source): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const piece of piecesOf(source)) {
    const text =
      typeof piece === 'string'
        ? piece
        : decoder.decode(piece, { stream: true });
    const lines = (rest + text).split('\n');
    rest = lines.pop() ?? '';
    yield* lines;
  }
  yield rest + decoder.decode();
}

/** Throws a `SyntaxError` for broken JSON. */
function parseLine(line: string): SitemapEntry {
  if (line.startsWith('{')) return JSON.parse(line) as SitemapUrl;
  const tab = line.indexOf('\t');
  return tab === -1
    ? line
    : { url: line.slice(0, tab).trim(), lastmod: line.slice(tab).trim() };
}

/**
 * Reads one entry per line: a URL, or a URL, a tab and a date, or a JSON object. Skips blank lines.
 * It checks only that it can read the line. The function that writes the entries checks what is in them.
 *
 * Unlike a sitemap, a list is your own input. So a line that it can't read, such as broken JSON, stops it
 * with a `TypeError`, unless you pass `skipInvalid`. That works as it does for writing.
 */
export async function* readLines(
  source: Source,
  options: Pick<ReadOptions, 'onIssue' | 'onLine' | 'signal'> &
    Pick<SharedOptions, 'skipInvalid'> = {}
): AsyncIterable<SitemapEntry> {
  const { onLine, signal } = options;
  const report = reporter(options);
  let line = 0;
  let dropped = 0;
  let isAnyUsable = false;
  signal?.throwIfAborted();
  for await (const raw of linesOf(source)) {
    signal?.throwIfAborted();
    line++;
    // Also takes away a byte order mark
    const text = raw.trim();
    if (!text) continue;
    let entry: SitemapEntry;
    try {
      entry = parseLine(text);
    } catch {
      dropped++;
      report({
        effect: 'entry-dropped',
        path: 'entry',
        message: 'is not valid JSON',
        line,
      });
      continue;
    }
    isAnyUsable = true;
    onLine?.(line);
    yield entry;
  }
  if (dropped > 0 && !isAnyUsable) {
    throw new TypeError(`No line is usable. All ${dropped} were left out`);
  }
}
