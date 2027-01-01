import { createReadStream } from 'node:fs';
import { pipeline, Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { LIMITS } from '../constants.js';
import { readEither, readLines, readSet } from '../xml/read.js';
import { destroyable, piecesOf } from '../xml/source.js';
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
const DECLARATION = /<\?xml\s/y;
/** The parts of a document that can hold any text. */
const QUOTING = /<(?:!--|!\[CDATA\[|\?)/g;
const ENDS: Record<string, string> = {
  '<!--': '-->',
  '<![CDATA[': ']]>',
  '<?': '?>',
};
const LONGEST_MARK = '<![CDATA['.length;
const BOM = '\u00EF\u00BB\u00BF';
const IS_XML = new RegExp(`^(?:${BOM})?\\s*<`);
/** Nothing yet, or only a part of a byte order mark. */
const IS_UNCLEAR = /^(?:\s*|\u00EF|\u00EF\u00BB|\u00EF\u00BB\u00BF[ \t\r\n]*)$/;

export async function* bytesOfFile(file: string): AsyncGenerator<Uint8Array> {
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

const bytesOfWeb = (url: string): AsyncGenerator<Uint8Array> =>
  destroyable(async function* (hold) {
    const request = new AbortController();
    // The server may never send the rest
    hold(() => request.abort());
    try {
      const response = await fetch(url, { signal: request.signal });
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
  });

/**
 * Finds the declaration of the next document. A comment, CDATA or an instruction such as `<?xml-stylesheet`
 * may quote one, so it goes past them.
 */
class Boundary {
  /** What ends the part that quotes. */
  private end: string | undefined;
  /** The declaration at the start is the document's own, which may follow a byte order mark. */
  private isAtStart = true;

  /** `length` bytes belong to this document. Without `isNext`, pass the others again, with more after them. */
  find(bytes: Buffer, isLast: boolean): { length: number; isNext: boolean } {
    const text = bytes.toString('latin1');
    const first = this.isAtStart ? text.indexOf('<') : -1;
    let position = 0;
    const stop = (length: number): { length: number; isNext: boolean } => {
      this.isAtStart &&= first === -1 || first >= length;
      return { length, isNext: false };
    };
    // The end of the text may cut a mark in two
    const upTo = (mark: number): { length: number; isNext: boolean } =>
      stop(isLast ? text.length : Math.max(position, text.length - mark + 1));
    for (;;) {
      if (this.end !== undefined) {
        const found = text.indexOf(this.end, position);
        if (found === -1) return upTo(this.end.length);
        position = found + this.end.length;
        this.end = undefined;
      }
      QUOTING.lastIndex = position;
      const start = QUOTING.exec(text);
      if (!start) return upTo(LONGEST_MARK);
      const [mark] = start;
      if (mark === '<?') {
        // A byte order mark right before the next declaration belongs to it
        const at =
          start.index >= position + BOM.length &&
          text.startsWith(BOM, start.index - BOM.length)
            ? start.index - BOM.length
            : start.index;
        // It takes the next characters to know
        if (!isLast && start.index > text.length - LONGEST_MARK) {
          return stop(at);
        }
        DECLARATION.lastIndex = start.index;
        if (DECLARATION.test(text) && start.index !== first) {
          return { length: at, isNext: true };
        }
      }
      this.end = ENDS[mark];
      position = start.index + mark.length;
    }
  }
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
    const boundary = new Boundary();
    let isOver = false;
    while (rest) {
      const { length, isNext } = boundary.find(rest, isOver);
      const done: Buffer = rest.subarray(0, length);
      lines += linesIn(done);
      rest = rest.subarray(length);
      if (isOver && !isNext) rest = undefined;
      yield done;
      if (isNext || isOver) return;
      const next = await more.next();
      if (next.done) isOver = true;
      else rest = Buffer.concat([rest as Buffer, Buffer.from(next.value)]);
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
    while (IS_UNCLEAR.test(start.toString('latin1'))) {
      const next = await pieces.next();
      if (next.done) break;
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
