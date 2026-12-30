import {
  Transform,
  type Writable,
  type TransformOptions,
  type TransformCallback,
} from 'node:stream';
import { finished } from 'node:stream/promises';
import {
  type IndexItem,
  type SitemapItemLoose,
  type Logger,
  ErrorLevel,
  IndexTagNames,
} from './types.js';
import { resolveLogger } from './logger.js';
import {
  errorMessage,
  escapeURL,
  formatSitemapDate,
  toError,
} from './utils.js';
import {
  closetag as sitemapCloseTag,
  RenderedEntry,
  measureHead,
  renderAhead,
  SitemapStream,
  stylesheetInclude,
  usesOwnEntryMethods,
} from './sitemap-stream.js';
import { element, otag, ctag } from './sitemap-xml.js';
import {
  DEFAULT_SITEMAP_ITEM_LIMIT,
  LIMITS,
  SITEMAP_NAMESPACE_URI,
} from './constants.js';
import { validateLimit, validateURL, validateXSLUrl } from './validation.js';

// Keyed by symbols, so that a subclass can have a field with the same name.
// `#private` members would do that too, but they fail behind a Proxy.
const kIndexedSitemaps = Symbol('indexedSitemaps');
const kIndexBytes = Symbol('indexBytes');
const kCountIndexEntry = Symbol('countIndexEntry');
const kReportOverLimit = Symbol('reportOverLimit');
const kSitemapCount = Symbol('sitemapCount');
const kStartSitemap = Symbol('startSitemap');
const kReportOversized = Symbol('reportOversized');
const kWriteMeasured = Symbol('writeMeasured');

export { IndexTagNames };

const xmlDec = '<?xml version="1.0" encoding="UTF-8"?>';

const sitemapIndexTagStart = `<sitemapindex xmlns="${SITEMAP_NAMESPACE_URI}">`;
const closetag = '</sitemapindex>';

/**
 * Options for the SitemapIndexStream
 */
export interface SitemapIndexStreamOptions extends TransformOptions {
  /**
   * Base URL for sitemap URLs that are paths. Must use http:// or https://
   */
  hostname?: string;

  /**
   * Whether to output the lastmod date only (no time)
   *
   * @default false
   */
  lastmodDateOnly?: boolean;

  /**
   * How to handle errors in passed in urls, and an index over 50,000 sitemaps
   * or 50 MB
   *
   * @default ErrorLevel.WARN
   */
  level?: ErrorLevel;

  /**
   * URL to an XSL stylesheet to include in the XML
   */
  xslUrl?: string;

  /**
   * Receives warnings about invalid index items, and an index over 50,000
   * sitemaps or 50 MB. Defaults to the console; pass `false` to silence.
   */
  logger?: Logger | false;
}
const defaultStreamOpts: SitemapIndexStreamOptions = {};

function resolveSitemapURL(url: string, hostname?: string): string {
  const resolved = hostname
    ? (URL.parse(url, hostname)?.toString() ?? url)
    : url;
  try {
    validateURL(resolved, 'Sitemap index URL');
    const escaped = escapeURL(resolved);
    if (escaped !== resolved) {
      validateURL(escaped, 'Sitemap index URL');
    }
    return escaped;
  } catch (error) {
    throw new Error(`Invalid URL in sitemap index: ${errorMessage(error)}`, {
      cause: error,
    });
  }
}

/**
 * `SitemapIndexStream` is a Transform stream that takes `IndexItem`s or sitemap URL strings and outputs a stream of sitemap index XML.
 *
 * It automatically handles the XML declaration and the opening and closing tags for the sitemap index.
 *
 * ⚠️ CAUTION: This object is `readable` and must be read (e.g. piped to a file or to /dev/null)
 * before `finish` will be emitted. Failure to read the stream will result in hangs.
 */
export class SitemapIndexStream extends Transform {
  hostname?: string;
  lastmodDateOnly: boolean;
  level: ErrorLevel;
  xslUrl?: string;
  logger: Logger;
  private hasHeadOutput: boolean;
  private [kIndexedSitemaps] = 0;
  private [kIndexBytes] = closetag.length;

  /**
   * `SitemapIndexStream` is a Transform stream that takes `IndexItem`s or sitemap URL strings and outputs a stream of sitemap index XML.
   *
   * It automatically handles the XML declaration and the opening and closing tags for the sitemap index.
   *
   * ⚠️ CAUTION: This object is `readable` and must be read (e.g. piped to a file or to /dev/null)
   * before `finish` will be emitted. Failure to read the stream will result in hangs.
   *
   * @throws {InvalidURLError} If `hostname` is not a valid http(s) URL
   */
  constructor(opts = defaultStreamOpts) {
    super({ ...opts, objectMode: true });
    if (opts.hostname !== undefined) {
      validateURL(opts.hostname, 'hostname');
    }
    this.hostname = opts.hostname;
    this.hasHeadOutput = false;
    this.lastmodDateOnly = opts.lastmodDateOnly || false;
    this.level = opts.level ?? ErrorLevel.WARN;
    this.logger = resolveLogger(ErrorLevel.WARN, opts.logger);
    if (opts.xslUrl !== undefined) {
      validateXSLUrl(opts.xslUrl);
    }
    this.xslUrl = opts.xslUrl;
  }

  private warn(...message: Parameters<Console['log']>): void {
    if (this.level !== ErrorLevel.SILENT) {
      this.logger('warn', ...message);
    }
  }

  private writeHeadOutput(): void {
    this.hasHeadOutput = true;
    let stylesheet = '';
    if (this.xslUrl) {
      stylesheet = stylesheetInclude(this.xslUrl);
    }
    const head = xmlDec + stylesheet + sitemapIndexTagStart;
    this[kIndexBytes] += Buffer.byteLength(head);
    this.push(head);
  }

  private [kCountIndexEntry](xml: string): void {
    const { MAX_SITEMAPS_PER_INDEX, MAX_SITEMAP_BYTES } = LIMITS;
    if (this[kIndexedSitemaps] === MAX_SITEMAPS_PER_INDEX) {
      this[kReportOverLimit](`${MAX_SITEMAPS_PER_INDEX} sitemaps`);
    }
    const bytes = this[kIndexBytes] + Buffer.byteLength(xml);
    if (this[kIndexBytes] <= MAX_SITEMAP_BYTES && bytes > MAX_SITEMAP_BYTES) {
      this[kReportOverLimit](`${MAX_SITEMAP_BYTES} bytes`);
    }
    this[kIndexedSitemaps]++;
    this[kIndexBytes] = bytes;
  }

  private [kReportOverLimit](limit: string): void {
    const message = `Sitemap index exceeds the limit of ${limit}`;
    if (this.level === ErrorLevel.THROW) {
      throw new RangeError(message);
    }
    this.warn(message);
  }

  _transform(
    item: IndexItem | string,
    encoding: string,
    callback: TransformCallback
  ): void {
    if (!this.hasHeadOutput) {
      this.writeHeadOutput();
    }

    try {
      let url = typeof item === 'string' ? item : item.url;
      if (!url || typeof url !== 'string') {
        const error = new Error(
          'Invalid sitemap index item: URL must be a non-empty string'
        );
        if (this.level === ErrorLevel.THROW) {
          callback(error);
          return;
        } else {
          this.warn(error.message, item);
        }
        callback();
        return;
      }

      try {
        url = resolveSitemapURL(url, this.hostname);
      } catch (error) {
        if (this.level === ErrorLevel.THROW) {
          throw error;
        }
        this.warn(errorMessage(error));
        callback();
        return;
      }

      let lastmod: string | undefined;
      if (typeof item !== 'string' && item.lastmod) {
        try {
          lastmod = formatSitemapDate(item.lastmod);
          if (this.lastmodDateOnly) {
            lastmod = lastmod.slice(0, 10);
          }
        } catch {
          const error = new Error(
            `Invalid lastmod date in sitemap index: ${item.lastmod}`
          );
          if (this.level === ErrorLevel.THROW) {
            callback(error);
            return;
          } else {
            this.warn(error.message);
          }
        }
      }

      const entry = [
        otag(IndexTagNames.sitemap),
        element(IndexTagNames.loc, url),
        ...(lastmod ? [element(IndexTagNames.lastmod, lastmod)] : []),
        ctag(IndexTagNames.sitemap),
      ];
      this[kCountIndexEntry](entry.join(''));
      entry.forEach((part) => this.push(part));
      callback();
    } catch (error) {
      callback(toError(error));
    }
  }

  _flush(cb: TransformCallback): void {
    if (!this.hasHeadOutput) {
      this.writeHeadOutput();
    }

    this.push(closetag);
    cb();
  }
}

/**
 * Callback function type for creating new sitemap streams when the item or size limit is reached.
 *
 * This function is called by SitemapAndIndexStream to create a new sitemap file when
 * the next item would exceed either the item `limit` or 50 MB (52,428,800
 * uncompressed bytes).
 *
 * @param i - The zero-based index of the sitemap file being created (0 for first sitemap,
 *            1 for second, etc.)
 * @returns A tuple or a promise resolving to a tuple containing:
 *          - [0]: IndexItem or URL string to add to the sitemap index
 *          - [1]: SitemapStream instance for writing sitemap items
 *          - [2]: Writable where the sitemap will be piped. It must not emit
 *                 'finish' until the data is stored.
 *
 * If other streams sit between the sitemap and the Writable, such as
 * `createGzip()`, connect them with `pipeline()` from `node:stream` rather than
 * `pipe()`, so a failure in any of them also fails the Writable.
 *
 * The index item is checked only after the tuple is available. If its URL is
 * invalid, the stream fails at every `ErrorLevel`, because the sitemap would be
 * missing from the index. The returned streams are destroyed, but a file the
 * callback has already created stays on disk, so validate the URL (for example
 * with `validateURL`) before opening the file.
 *
 * @example
 * ```typescript
 * const getSitemapStream = (i: number) => {
 *   const sitemapStream = new SitemapStream();
 *   const path = `./sitemap-${i}.xml`;
 *   const writeStream = createWriteStream(path);
 *   sitemapStream.pipe(writeStream);
 *   return [`https://example.com/${path}`, sitemapStream, writeStream];
 * };
 * ```
 */
type getSitemapStreamFunc = (i: number) => SitemapTuple | Promise<SitemapTuple>;

type SitemapTuple = [IndexItem | string, SitemapStream, Writable];

/**
 * Options for the SitemapAndIndexStream
 *
 * @extends {SitemapIndexStreamOptions}
 */
export interface SitemapAndIndexStreamOptions extends SitemapIndexStreamOptions {
  /**
   * Base URL for sitemap URLs that are paths. Must use http:// or https://
   *
   * Applies only to the sitemap URLs in the index. For page URLs, set the
   * `hostname` of each `SitemapStream` that `getSitemapStream` returns.
   */
  hostname?: string;

  /**
   * Max number of items in each sitemap XML file.
   *
   * When the next item would exceed this limit or 50 MB (52,428,800
   * uncompressed bytes), the current sitemap file will be closed,
   * a wait for `finish` on the target write stream will happen,
   * and a new sitemap file will be created.
   *
   * Must be an integer from 1 to 50,000.
   *
   * @default 45000
   */
  limit?: number;

  /**
   * Callback for SitemapIndexAndStream that creates a new sitemap stream for a given sitemap index.
   *
   * Called when a new sitemap file is needed.
   *
   * The Writable is the destination where the sitemap is piped.
   * SitemapAndIndexStream waits for its `finish` event before moving on to
   * the next sitemap. The target must not finish until its data is stored.
   *
   * @param i - The index of the sitemap file
   * @returns A tuple or a promise resolving to a tuple containing the index
   * item, the sitemap stream, and the Writable destination
   */
  getSitemapStream: getSitemapStreamFunc;
}

interface OpenSitemap {
  sitemap: SitemapStream;
  target?: Writable;
  finished: Promise<void>;
  rendersAhead: boolean;
  items: number;
  bytes: number;
}

interface MeasuredEntry {
  chunk: SitemapItemLoose | RenderedEntry;
  bytes: number;
}

function destroySitemapStreams(tuple: SitemapTuple): void {
  for (const stream of [tuple[1], tuple[2]]) {
    if (typeof stream?.destroy === 'function') {
      stream.destroy();
    }
  }
}

function measure(
  { sitemap, rendersAhead }: OpenSitemap,
  item: SitemapItemLoose
): MeasuredEntry {
  const rendered = rendersAhead ? renderAhead(sitemap, item) : undefined;
  return rendered ?? { chunk: item, bytes: 0 };
}

/**
 * `SitemapAndIndexStream` is a Transform stream that takes in sitemap items,
 * writes them to sitemap files, adds the sitemap files to a sitemap index,
 * and creates new sitemap files when the next item would exceed the `limit` or
 * 50 MB (52,428,800 uncompressed bytes).
 *
 * An item that is too large for any sitemap is written to its own sitemap with a
 * warning, or fails the stream at `ErrorLevel.THROW`. A stream that overrides
 * `itemXML`, `write`, `_write`, `_writev`, `_transform` or `_construct` is split
 * only by `limit`.
 *
 * It waits for the target stream of the current sitemap file to finish before
 * moving on to the next if the target stream is returned by the `getSitemapStream`
 * callback in the 3rd position of the tuple.
 *
 * ⚠️ CAUTION: This object is `readable` and must be read (e.g. piped to a file or to /dev/null)
 * before `finish` will be emitted. Failure to read the stream will result in hangs.
 */
export class SitemapAndIndexStream extends SitemapIndexStream {
  private [kSitemapCount]: number;
  private getSitemapStream: getSitemapStreamFunc;
  private limit: number;
  private current?: OpenSitemap;

  /**
   * `SitemapAndIndexStream` is a Transform stream that takes in sitemap items,
   * writes them to sitemap files, adds the sitemap files to a sitemap index,
   * and creates new sitemap files when the next item would exceed the `limit` or
   * 50 MB (52,428,800 uncompressed bytes).
   *
   * It waits for the target stream of the current sitemap file to finish before
   * moving on to the next if the target stream is returned by the `getSitemapStream`
   * callback in the 3rd position of the tuple.
   *
   * ⚠️ CAUTION: This object is `readable` and must be read (e.g. piped to a file or to /dev/null)
   * before `finish` will be emitted. Failure to read the stream will result in hangs.
   *
   * @throws {InvalidLimitError} If `limit` is not an integer from 1 to 50,000
   */
  constructor(opts: SitemapAndIndexStreamOptions) {
    super(opts);
    this[kSitemapCount] = 0;
    this.getSitemapStream = opts.getSitemapStream;
    this.limit = opts.limit ?? DEFAULT_SITEMAP_ITEM_LIMIT;

    validateLimit(this.limit);
  }

  _transform(
    item: SitemapItemLoose,
    encoding: string,
    callback: TransformCallback
  ): void {
    const { current } = this;
    if (!current) {
      this[kStartSitemap](item, encoding, callback);
      return;
    }
    if (current.items < this.limit) {
      const entry = measure(current, item);
      if (current.bytes + entry.bytes <= LIMITS.MAX_SITEMAP_BYTES) {
        this[kWriteMeasured](current, entry, callback);
        return;
      }
    }
    this.closeCurrentSitemap().then(() => {
      if (!this.destroyed) {
        this[kStartSitemap](item, encoding, callback);
      }
    }, callback);
  }

  private [kStartSitemap](
    item: SitemapItemLoose,
    encoding: string,
    callback: TransformCallback
  ): void {
    const sitemapIndex = this[kSitemapCount];
    const onError = (err: unknown): void => {
      if (!this.destroyed) {
        callback(
          new Error(
            `getSitemapStream callback threw an error for index ${sitemapIndex}: ${errorMessage(err)}`,
            { cause: err }
          )
        );
      }
    };

    let result: ReturnType<getSitemapStreamFunc>;
    try {
      result = this.getSitemapStream(sitemapIndex);
    } catch (err) {
      onError(err);
      return;
    }

    const start = (tuple: ReturnType<getSitemapStreamFunc>): void => {
      if (this.destroyed) {
        if (Array.isArray(tuple)) {
          destroySitemapStreams(tuple);
        }
        return;
      }

      let next: OpenSitemap;
      let entry: MeasuredEntry;
      try {
        next = this.createSitemap(tuple, encoding, sitemapIndex);
        entry = measure(next, item);
        this[kReportOversized](next.bytes + entry.bytes);
      } catch (err) {
        callback(err as Error);
        return;
      }
      this[kWriteMeasured](next, entry, callback);
    };

    if (!Array.isArray(result) && typeof result?.then === 'function') {
      result.then(start, onError);
    } else {
      start(result);
    }
  }

  private [kReportOversized](bytes: number): void {
    if (bytes <= LIMITS.MAX_SITEMAP_BYTES) return;
    const message = `Sitemap entry produces a ${bytes}-byte sitemap, exceeding the ${LIMITS.MAX_SITEMAP_BYTES}-byte limit`;
    if (this.level === ErrorLevel.THROW) {
      throw new RangeError(message);
    }
    this['warn'](message);
  }

  private async closeCurrentSitemap(): Promise<void> {
    const current = this.current;
    if (!current) {
      return;
    }
    current.sitemap.end();
    await current.finished;
    this.current = undefined;
  }

  private [kWriteMeasured](
    current: OpenSitemap,
    { chunk, bytes }: MeasuredEntry,
    callback: TransformCallback
  ): void {
    let writable: boolean;
    try {
      writable = current.sitemap.write(chunk);
    } catch (err) {
      callback(err as Error);
      return;
    }
    current.items++;
    current.bytes += bytes;
    if (writable) {
      process.nextTick(callback);
    } else {
      current.sitemap.once('drain', callback);
    }
  }

  /**
   * Destroys the open sitemap and its target, if any, so a stopped stream
   * does not leave a file descriptor open.
   */
  _destroy(err: Error | null, cb: (error?: Error | null) => void): void {
    this.current?.sitemap.destroy();
    this.current?.target?.destroy();
    super._destroy(err, cb);
  }

  /**
   * Called when the stream is finished.
   * Closes the last sitemap before writing the end of the sitemap index.
   */
  _flush(cb: TransformCallback): void {
    this.closeCurrentSitemap()
      .then(() => {
        super._flush(cb);
      })
      .catch(cb);
  }

  private createSitemap(
    result: ReturnType<getSitemapStreamFunc>,
    encoding: string,
    sitemapIndex: number
  ): OpenSitemap {
    if (!Array.isArray(result) || result.length !== 3) {
      throw new Error(
        `getSitemapStream must return a 3-element array [IndexItem | string, SitemapStream, Writable], got: ${typeof result}`
      );
    }

    const [idxItem, sitemap, target] = result;
    try {
      this.addToIndex(idxItem, sitemap, target, encoding);
    } catch (err) {
      destroySitemapStreams(result);
      throw err;
    }

    sitemap.on('error', (err) => this.destroy(err));

    const opts = { readable: false, cleanup: true };
    const finishedBoth = Promise.all([
      finished(sitemap, opts),
      target && finished(target, opts),
    ]).then(() => {
      // finished() also resolves when a stream is destroyed after end() but
      // before its data is written, which would pass off a truncated file as
      // complete.
      for (const stream of [sitemap, target]) {
        if (stream?.writableFinished === false) {
          throw Object.assign(
            new Error(
              `Sitemap ${sitemapIndex} was destroyed before it was fully written`
            ),
            { code: 'ERR_STREAM_PREMATURE_CLOSE' }
          );
        }
      }
    });
    finishedBoth.catch((err: Error) => this.destroy(err));
    this[kSitemapCount]++;
    const rendersAhead = usesOwnEntryMethods(sitemap);
    const current = {
      sitemap,
      target,
      finished: finishedBoth,
      rendersAhead,
      items: 0,
      bytes: sitemapCloseTag.length + (rendersAhead ? measureHead(sitemap) : 0),
    };
    this.current = current;

    return current;
  }

  private addToIndex(
    idxItem: IndexItem | string,
    sitemap: SitemapStream,
    target: Writable | undefined,
    encoding: string
  ): void {
    if (
      !idxItem ||
      (typeof idxItem !== 'string' && typeof idxItem !== 'object')
    ) {
      throw new Error(
        'getSitemapStream must return an IndexItem or string as the first element'
      );
    }

    if (!sitemap || typeof sitemap.write !== 'function') {
      throw new Error(
        'getSitemapStream must return a SitemapStream as the second element'
      );
    }

    if (target && typeof target.write !== 'function') {
      throw new Error(
        'getSitemapStream must return a Writable or undefined as the third element'
      );
    }

    // The index can skip a bad URL, but here that would lose a whole sitemap
    const url = typeof idxItem === 'string' ? idxItem : idxItem.url;
    if (!url || typeof url !== 'string') {
      throw new Error(
        'getSitemapStream must return an index item with a non-empty URL string as the first element'
      );
    }
    resolveSitemapURL(url, this.hostname);

    let indexItemError: Error | null | undefined;
    super._transform(idxItem, encoding, (err) => {
      indexItemError = err;
    });
    if (indexItemError) {
      throw indexItemError;
    }
  }
}
