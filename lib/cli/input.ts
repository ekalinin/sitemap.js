import { createReadStream } from 'node:fs';
import { pipeline, Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { LIMITS } from '../constants.js';
import { readEither, readLines, readSet } from '../xml/read.js';
import { piecesOf } from '../xml/source.js';
import type {
  Issue,
  ParsedUrl,
  SitemapEntry,
  SitemapRef,
} from '../xml/types.js';
import { say, Stop, systemError, type Place } from './output.js';

/** A page, or a sitemap that an index lists. */
export type Row = { place: Place } & (
  { kind: 'page'; entry: SitemapEntry } | { kind: 'sitemap'; entry: SitemapRef }
);
/** Hears about each problem. A list is your own input, and a sitemap may not be. */
export type Tell = (place: Place, issue: Issue, isList: boolean) => void;

const WEB = /^https?:\/\//i;
const GZIP_MARK = Buffer.of(0x1f, 0x8b);
const NEWLINE = 10;
const DECLARATION = '<?xml';
const IS_XML = /^(?:\u00EF\u00BB\u00BF)?\s*</;

async function* bytesOfFile(file: string): AsyncGenerator<Uint8Array> {
  if (file === '-' && process.stdin.isTTY) {
    say('Reading from the keyboard. Press Ctrl+D to finish');
  }
  try {
    yield* file === '-' ? process.stdin : createReadStream(file);
  } catch (error) {
    throw systemError(error, file);
  }
}

/** Unlike `DecompressionStream`, takes gzip files that follow each other, as `cat *.xml.gz` gives them. */
async function* unzipped(
  chunks: AsyncGenerator<Uint8Array>
): AsyncGenerator<Uint8Array> {
  let start = Buffer.alloc(0);
  while (start.length < GZIP_MARK.length) {
    const next = await chunks.next();
    if (next.done) break;
    start = Buffer.concat([start, next.value]);
  }
  const all = (async function* () {
    if (start.length > 0) yield start;
    yield* chunks;
  })();
  if (!start.subarray(0, GZIP_MARK.length).equals(GZIP_MARK)) {
    yield* all;
    return;
  }
  const gunzip = createGunzip();
  pipeline(Readable.from(all), gunzip, (error) => {
    if (error) gunzip.destroy(error);
  });
  yield* gunzip;
}

async function* bytesOfWeb(url: string): AsyncGenerator<Uint8Array> {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Stop(`${url}: ${response.status} ${response.statusText}`, 2);
    }
    if (response.body) yield* response.body;
  } catch (error) {
    if (error instanceof Stop) throw error;
    const { message, cause } = error as Error;
    throw new Stop(
      `${url}: ${(cause as Error | undefined)?.message || message}`,
      2
    );
  }
}

/** Finds where the next document starts, after `from`. */
function nextDocument(bytes: Buffer, from: number): number {
  let i = from - 1;
  do i = bytes.indexOf(DECLARATION, i + 1);
  while (
    // <?xml-stylesheet belongs to the same document
    i !== -1 &&
    !/\s/.test(String.fromCharCode(bytes[i + 5] ?? 0))
  );
  return i;
}

const linesIn = (bytes: Buffer): number => {
  let count = 0;
  for (let i = -1; (i = bytes.indexOf(NEWLINE, i + 1)) !== -1;) count++;
  return count;
};

interface XmlDocument {
  chunks: AsyncIterable<Uint8Array>;
  /** The line breaks before it. */
  offset: number;
}

/** Splits documents that follow each other, as `cat` and `gzip -dc` give them. Read each one to its end. */
async function* documentsOf(
  start: Buffer,
  more: AsyncIterator<Uint8Array | string>
): AsyncGenerator<XmlDocument> {
  let rest: Buffer | undefined = start;
  let lines = 0;
  async function* one(): AsyncGenerator<Uint8Array> {
    // After its own declaration, which may follow a byte order mark
    let from = (rest?.indexOf('<') ?? 0) + 1;
    while (rest) {
      const end = nextDocument(rest, from);
      if (end !== -1) {
        const last: Buffer = rest.subarray(0, end);
        lines += linesIn(last);
        rest = rest.subarray(end);
        yield last;
        return;
      }
      const next = await more.next();
      // A declaration may be cut in two
      const keep: number = next.done ? 0 : DECLARATION.length;
      const done: Buffer = rest.subarray(0, Math.max(0, rest.length - keep));
      lines += linesIn(done);
      rest = next.done
        ? undefined
        : Buffer.concat([rest.subarray(done.length), Buffer.from(next.value)]);
      from = Math.max(0, from - done.length);
      yield done;
    }
  }
  while (rest) yield { offset: lines, chunks: one() };
}

/** Turns an error of the reader into one that names the place. */
function dataError(error: unknown, file: string, offset = 0): unknown {
  if (String((error as NodeJS.ErrnoException).code).startsWith('Z_')) {
    return new Stop("Can't read the gzip data", 1, { file });
  }
  const isData = error instanceof TypeError || error instanceof RangeError;
  if (!isData) return error;
  const [found, line] = / at line (\d+)/.exec(error.message) ?? [];
  return found === undefined
    ? new Stop(error.message, 1, { file })
    : new Stop(error.message.replace(found, ''), 1, {
        file,
        line: offset + Number(line),
      });
}

async function* rowsOfXml(
  { chunks, offset }: XmlDocument,
  file: string,
  tell: Tell
): AsyncGenerator<Row> {
  let line = 0;
  let bytes = 0;
  let count = 0;
  let news = 0;
  const warn = (path: string, message: string): void =>
    tell(
      { file, line: offset + line },
      { effect: 'warning', path, message },
      false
    );
  const { entries, isIndex } = readEither(
    (async function* () {
      for await (const chunk of chunks) {
        bytes += chunk.length;
        yield chunk;
      }
    })(),
    {
      maxEntries: Infinity,
      onLine: (now) => (line = now),
      onIssue: (issue) =>
        tell({ file, line: offset + (issue.line ?? line) }, issue, false),
    }
  );
  try {
    for await (const entry of entries) {
      const place = { file, line: offset + line };
      if (++count === LIMITS.MAX_SITEMAP_ITEM_LIMIT + 1) {
        warn('entry', `is past the ${count - 1} that one file can hold`);
      }
      if (isIndex()) {
        yield { place, kind: 'sitemap', entry };
        continue;
      }
      const page = entry as ParsedUrl;
      if (page.news && ++news === LIMITS.MAX_NEWS_PER_SITEMAP + 1) {
        warn(
          'news',
          `is past the ${news - 1} that Google reads in one sitemap`
        );
      }
      yield { place, kind: 'page', entry: page };
    }
  } catch (error) {
    throw dataError(error, file, offset);
  }
  if (bytes > LIMITS.MAX_SITEMAP_BYTES) {
    warn('file', `is longer than ${LIMITS.MAX_SITEMAP_BYTES} bytes`);
  }
}

async function* rowsOfList(
  chunks: AsyncIterable<Uint8Array | string>,
  file: string,
  tell: Tell
): AsyncGenerator<Row> {
  let line = 0;
  let good = 0;
  let bad = 0;
  const entries = readLines(chunks, {
    skipInvalid: true,
    onLine: (now) => (line = now),
    onIssue: (issue) => {
      bad++;
      tell({ file, line: issue.line ?? line }, issue, true);
    },
  });
  try {
    for await (const entry of entries) {
      good++;
      const place = { file, line };
      // How `read` prints the lines of an index
      if (typeof entry === 'object' && 'sitemap' in entry) {
        const { sitemap, ...others } = entry;
        yield {
          place,
          kind: 'sitemap',
          entry: { ...others, url: sitemap as string },
        };
      } else yield { place, kind: 'page', entry };
    }
  } catch (error) {
    // Each line was reported already
    if (error instanceof TypeError && bad > 0 && good === 0) return;
    throw dataError(error, file);
  }
}

/** Follows an index, because the address of each sitemap is a web address too. */
async function* rowsOfWeb(url: string, tell: Tell): AsyncGenerator<Row> {
  let file = url;
  let line = 0;
  const pages = readSet(
    url,
    (one) => {
      file = one;
      line = 0;
      if (!WEB.test(one)) {
        throw new Stop(`"${one}" in ${url} isn't a web address`, 1);
      }
      return bytesOfWeb(one);
    },
    {
      maxEntries: Infinity,
      onLine: (now) => (line = now),
      onIssue: (issue) =>
        tell({ file, line: issue.line ?? line }, issue, false),
    }
  );
  try {
    for await (const entry of pages) {
      yield { place: { file, line }, kind: 'page', entry };
    }
  } catch (error) {
    throw dataError(error, file);
  }
}

/** Reads a sitemap, an index or a list, whatever the name of the file is. */
export async function* rowsOf(file: string, tell: Tell): AsyncGenerator<Row> {
  if (WEB.test(file)) {
    yield* rowsOfWeb(file, tell);
    return;
  }
  const pieces = piecesOf(unzipped(bytesOfFile(file)));
  try {
    let start = Buffer.alloc(0);
    while (!/[^\s]/.test(start.toString('latin1'))) {
      const next = await pieces.next();
      if (next.done) return;
      start = Buffer.concat([start, Buffer.from(next.value)]);
    }
    if (IS_XML.test(start.toString('latin1'))) {
      for await (const document of documentsOf(start, pieces)) {
        yield* rowsOfXml(document, file, tell);
      }
      return;
    }
    const all = (async function* () {
      yield start;
      yield* pieces;
    })();
    yield* rowsOfList(all, file, tell);
  } catch (error) {
    throw dataError(error, file);
  } finally {
    await pieces.return(undefined);
  }
}
