/*!
 * Sitemap
 * Copyright(c) 2011 Eugene Kalinin
 * MIT Licensed
 */
import {
  createWriteStream,
  existsSync,
  statSync,
  type WriteStream,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  pipeline,
  Readable,
  Transform,
  PassThrough,
  type Duplex,
  type ReadableOptions,
  type TransformOptions,
  Writable,
  finished,
} from 'node:stream';
import { createInterface, Interface } from 'node:readline';
import { createGzip, type Gzip } from 'node:zlib';
import { URL } from 'node:url';
import type {
  SitemapItem,
  SitemapItemLoose,
  Img,
  LinkItem,
  VideoItem,
  CharDataBuffer,
  CharDataHandlers,
  SitemapFileOptions,
} from './types.js';
import { EnumYesNo } from './types.js';
import {
  GZIP_INPUT_CHUNK_LENGTH,
  LIMITS,
  MAX_SHOWN_URL_LENGTH,
  MAX_SITEMAP_YEAR,
} from './constants.js';
import { isValidISODate, validateURL } from './validation.js';

export function createCharDataBuffer({
  onText,
  onOverflow,
}: CharDataHandlers): CharDataBuffer {
  let charData = '';
  let overflow = false;
  const openTags: string[] = [];

  const flush = (): void => {
    const tag = openTags[openTags.length - 1];
    const text = charData.trim();
    charData = '';
    if (overflow) {
      overflow = false;
      onOverflow(
        `character data for ${tag} exceeds max length of ${LIMITS.MAX_PARSER_CHAR_DATA_LENGTH}`
      );
    } else if (text) {
      onText(tag, text);
    }
  };

  return {
    openTag(name: string): void {
      flush();
      openTags.push(name);
    },
    append(text: string): void {
      if (overflow) {
        return;
      }
      if (charData.length + text.length > LIMITS.MAX_PARSER_CHAR_DATA_LENGTH) {
        overflow = true;
        charData = '';
        return;
      }
      charData += text;
    },
    closeTag(): void {
      flush();
      openTags.pop();
    },
  };
}

function followSources(
  dest: Readable,
  sources: Readable[],
  onEnd: () => void
): void {
  const unfinished = new Set(sources);
  const ended = (source: Readable): void => {
    if (unfinished.delete(source) && unfinished.size === 0) {
      onEnd();
    }
  };
  for (const source of sources) {
    // finished() can wait for a close that never comes, and can miss an error
    // that follows 'end'
    source.once('end', () => ended(source));
    source.on('error', (err) => dest.destroy(err));
    finished(source, { writable: false }, (err) =>
      err ? dest.destroy(err) : ended(source)
    );
  }
  dest.once('close', () => {
    for (const source of unfinished) {
      // Not source.destroy(), which cuts off the response to a server request
      const sink = new Writable({ objectMode: true });
      // eslint-disable-next-line local/pipeline-error -- the error is always the early close of sink
      pipeline(source, sink, () => undefined);
      sink.destroy();
    }
  });
}

export function pipeInto<T extends Duplex>(dest: T, ...sources: Readable[]): T {
  if (sources.length === 0) {
    dest.end();
  }
  const maxListeners = dest.getMaxListeners();
  if (maxListeners !== 0) {
    dest.setMaxListeners(maxListeners + sources.length);
  }
  followSources(dest, sources, () => dest.end());
  for (const source of sources) {
    // eslint-disable-next-line no-restricted-syntax -- followSources() handles the error
    source.pipe(dest, { end: false });
  }
  return dest;
}

/**
 * Combines multiple streams into one
 */
export function mergeStreams(
  streams: Readable[],
  options?: TransformOptions
): Readable {
  return pipeInto(new PassThrough(options), ...streams);
}

export interface ReadlineStreamOptions extends ReadableOptions {
  input: Readable;
}

/**
 * Wraps node's ReadLine in a stream
 */
export class ReadlineStream extends Readable {
  private _source: Interface;
  constructor(options: ReadlineStreamOptions) {
    super({ ...options, objectMode: true });

    this._source = createInterface({
      input: options.input,
      terminal: false,
      crlfDelay: Infinity,
    });

    this._source.on('error', (err: Error) => this.destroy(err));
    this.once('close', () => this._source.close());
    followSources(this, [options.input], () => this._source.close());

    this._source.on('line', (chunk) => {
      if (!this.push(chunk)) this._source.pause();
    });

    this._source.on('close', () => {
      this.push(null);
    });
  }

  _read(size: number): void {
    this._source.resume();
  }
}

/** Shorten a long line for an error message, keeping the text around `index` */
function shortenLine(line: string, index = 0): string {
  const start = Math.max(
    0,
    Math.min(
      index - MAX_SHOWN_URL_LENGTH / 2,
      line.length - MAX_SHOWN_URL_LENGTH
    )
  );
  const end = start + MAX_SHOWN_URL_LENGTH;
  return `${start > 0 ? '...' : ''}${line.substring(start, end)}${end < line.length ? '...' : ''}`;
}

/**
 * Takes a stream likely from fs.createReadStream('./path') and returns a stream
 * of sitemap items
 * @param stream a stream of line separated urls.
 * @param opts.isJSON is the stream line separated JSON. leave undefined to guess
 */
export function lineSeparatedURLsToSitemapOptions(
  stream: Readable,
  { isJSON }: { isJSON?: boolean } = {}
): Readable {
  return pipeInto(
    new Transform({
      objectMode: true,
      transform: (raw: string, encoding, cb): void => {
        const line = raw.trim();
        if (!line) {
          cb();
          return;
        }
        if (isJSON === undefined && (line[0] === '[' || line[0] === '"')) {
          cb(
            new Error(`Expected a URL or JSON object, got ${shortenLine(line)}`)
          );
          return;
        }
        if (isJSON || (isJSON === undefined && line[0] === '{')) {
          let item: unknown;
          try {
            item = JSON.parse(line);
          } catch (err) {
            cb(toError(err));
            return;
          }
          cb(null, item);
        } else if (isJSON === undefined && line.includes('\t')) {
          // new URL() drops tabs, which would join the columns into one URL
          const shown = shortenLine(line, line.indexOf('\t')).replaceAll(
            '\t',
            '\\t'
          );
          cb(
            new Error(
              `Expected one URL per line, got a tab in ${shown}. To set lastmod or other fields, use a JSON object`
            )
          );
        } else {
          cb(null, line);
        }
      },
    }),
    new ReadlineStream({ input: stream })
  );
}

export function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

function boolToYESNO(bool?: boolean | EnumYesNo): EnumYesNo | undefined {
  if (bool === undefined) {
    return undefined;
  }
  if (typeof bool === 'boolean') {
    return bool ? EnumYesNo.yes : EnumYesNo.no;
  }
  return bool;
}

function toPriority(priority: number | string): number {
  if (
    typeof priority === 'string' &&
    LIMITS.PRIORITY_STRING_REGEX.test(priority)
  ) {
    return Number(priority);
  }
  return priority as number;
}

export function formatSitemapDate(value: string | Date): string {
  const date = new Date(value);
  const year = date.getUTCFullYear();
  if (year < 0 || year > MAX_SITEMAP_YEAR) {
    if (typeof value === 'string' && isValidISODate(value)) {
      return value;
    }
    throw new RangeError('Invalid time value');
  }
  return date.toISOString();
}

// Matches only URLs that `new URL()` returns unchanged, which saves parsing them.
const NORMALIZED_URL =
  /^https?:\/\/(?:[a-z\d]+(?:-[a-z\d]+)*\.)+[a-z]+(?:\/(?:[\w~-][\w~.-]*)?)+$/;

/** Escapes a URL and completes it with `hostname`, as `new URL()` does. */
export function escapeURL(url: string, hostname?: string): string {
  return typeof url === 'string' && NORMALIZED_URL.test(url)
    ? url
    : new URL(url, hostname).toString();
}

function escapeIfURL(value: string, hostname?: string): string {
  try {
    return escapeURL(value, hostname);
  } catch {
    return value;
  }
}

/**
 * Converts the passed in sitemap entry into one capable of being consumed by SitemapItem
 */
export function normalizeURL(
  elem: string | SitemapItemLoose,
  hostname?: string,
  lastmodDateOnly = false
): SitemapItem {
  const smi: SitemapItem = {
    img: [],
    video: [],
    links: [],
    url: '',
  };

  if (typeof elem === 'string') {
    smi.url = new URL(elem, hostname).toString();
    return smi;
  }

  const {
    url,
    img,
    links,
    video,
    lastmodfile,
    lastmodISO,
    lastmod,
    priority,
    ...other
  } = elem;

  Object.assign(smi, other);

  if (priority !== undefined) {
    smi.priority = toPriority(priority);
  }

  // With a hostname, parse the URL every time, so that a bad hostname throws
  smi.url =
    hostname === undefined ? escapeURL(url) : new URL(url, hostname).toString();

  if (smi.ampLink) {
    smi.ampLink = escapeIfURL(smi.ampLink, hostname);
  }
  if (smi.androidLink) {
    smi.androidLink = escapeIfURL(smi.androidLink, hostname);
  }

  if (img) {
    smi.img = (Array.isArray(img) ? img : [img]).map((el): Img => {
      if (typeof el === 'string') {
        return { url: escapeURL(el, hostname) };
      }
      const image = { ...el, url: escapeURL(el.url, hostname) };
      if (image.license) {
        image.license = escapeIfURL(image.license, hostname);
      }
      return image;
    });
  }

  if (links) {
    smi.links = links.map((link: LinkItem) => ({
      ...link,
      url: escapeURL(link.url, hostname),
    }));
  }

  if (video) {
    smi.video = (Array.isArray(video) ? video : [video]).map(
      (video): VideoItem => {
        const nv: VideoItem = {
          ...video,
          'player_loc:allow_embed': boolToYESNO(
            video['player_loc:allow_embed']
          ),
          family_friendly: boolToYESNO(video.family_friendly),
          live: boolToYESNO(video.live),
          requires_subscription: boolToYESNO(video.requires_subscription),
          tag: [],
          rating: undefined,
        };

        if (nv.thumbnail_loc) {
          nv.thumbnail_loc = escapeIfURL(nv.thumbnail_loc, hostname);
        }
        if (nv.content_loc) {
          nv.content_loc = escapeIfURL(nv.content_loc, hostname);
        }
        if (nv.player_loc) {
          nv.player_loc = escapeIfURL(nv.player_loc, hostname);
        }
        if (nv.gallery_loc) {
          nv.gallery_loc = escapeIfURL(nv.gallery_loc, hostname);
        }
        if (nv['uploader:info']) {
          nv['uploader:info'] = escapeIfURL(nv['uploader:info'], hostname);
        }

        if (video.tag !== undefined) {
          nv.tag = !Array.isArray(video.tag) ? [video.tag] : video.tag;
        }

        if (video.rating !== undefined) {
          if (typeof video.rating === 'string') {
            const parsedRating = parseFloat(video.rating);
            if (Number.isNaN(parsedRating)) {
              throw new Error(
                `Invalid video rating "${video.rating}" for URL "${elem.url}": must be a valid number`
              );
            }
            nv.rating = parsedRating;
          } else {
            nv.rating = video.rating;
          }
        }

        if (typeof video.view_count === 'string') {
          const parsedViewCount = parseInt(video.view_count, 10);
          if (Number.isNaN(parsedViewCount)) {
            throw new Error(
              `Invalid video view_count "${video.view_count}" for URL "${elem.url}": must be a valid number`
            );
          }
          if (parsedViewCount < 0) {
            throw new Error(
              `Invalid video view_count "${video.view_count}" for URL "${elem.url}": cannot be negative`
            );
          }
          nv.view_count = parsedViewCount;
        } else if (typeof video.view_count === 'number') {
          nv.view_count = video.view_count;
        }
        return nv;
      }
    );
  }

  const modified = lastmodfile
    ? statSync(lastmodfile).mtime
    : lastmodISO || lastmod;
  if (modified) {
    try {
      smi.lastmod = formatSitemapDate(modified);
    } catch {
      if (lastmodfile) {
        throw new Error(
          `Invalid date from file stats for URL "${smi.url}": file modification time is invalid`
        );
      }
      const field = lastmodISO ? 'lastmodISO' : 'lastmod';
      throw new Error(
        `Invalid ${field} "${modified}" for URL "${smi.url}": must be a valid date string`
      );
    }
  }

  if (lastmodDateOnly && smi.lastmod) {
    smi.lastmod = smi.lastmod.slice(0, 10);
  }

  return smi;
}

export function joinChunks(): Transform {
  let pending = '';
  return new Transform({
    decodeStrings: false,
    transform(chunk: string, encoding, cb): void {
      pending += chunk;
      if (pending.length < GZIP_INPUT_CHUNK_LENGTH) {
        cb();
        return;
      }
      const joined = pending;
      pending = '';
      cb(null, joined);
    },
    flush(cb): void {
      cb(null, pending || undefined);
    },
  });
}

export function createGzipStreams(): [Transform, Gzip] {
  return [joinChunks(), createGzip()];
}

export function pipeSitemapToFile(
  sitemap: Readable,
  writeStream: Writable,
  gzip: boolean,
  onError: (err: Error) => void
): void {
  const streams = gzip
    ? [sitemap, ...createGzipStreams(), writeStream]
    : [sitemap, writeStream];
  pipeline(streams, (err) => {
    if (err) {
      onError(err);
    }
  });
}

export function findUp(
  relativePath: string,
  fromDir: string
): string | undefined {
  let dir = fromDir;
  for (;;) {
    const candidate = resolve(dir, relativePath);
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
}

export function openSitemapFile<S extends Readable>(
  index: number,
  sitemap: S,
  { destinationDir, gzip, toURL, urlParamName, onError }: SitemapFileOptions
): [string, S, WriteStream] {
  const fileName = `sitemap-${index}.xml${gzip ? '.gz' : ''}`;
  const url = toURL(fileName);
  validateURL(url, urlParamName);

  const writeStream = createWriteStream(resolve(destinationDir, fileName));
  pipeSitemapToFile(sitemap, writeStream, gzip, onError);
  return [url, sitemap, writeStream];
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
