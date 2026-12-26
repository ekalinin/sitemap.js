import { WriteStream } from 'node:fs';
import {
  Transform,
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
import { errorMessage } from './utils.js';
import {
  getSitemapMeasurer,
  PRE_SERIALIZED,
  SitemapStream,
  stylesheetInclude,
} from './sitemap-stream.js';
import { element, otag, ctag } from './sitemap-xml.js';
import {
  DEFAULT_SITEMAP_ITEM_LIMIT,
  LIMITS,
  SITEMAP_NAMESPACE_URI,
} from './constants.js';
import { validateLimit, validateURL, validateXSLUrl } from './validation.js';
import { toError } from './utils.js';

export { IndexTagNames };

const xmlDec = '<?xml version="1.0" encoding="UTF-8"?>';

const sitemapIndexTagStart = `<sitemapindex xmlns="${SITEMAP_NAMESPACE_URI}">`;
const closetag = '</sitemapindex>';

/**
 * Options for the SitemapIndexStream
 */
export interface SitemapIndexStreamOptions extends TransformOptions {
  /**
   * Whether to output the lastmod date only (no time)
   *
   * @default false
   */
  lastmodDateOnly?: boolean;

  /**
   * How to handle errors in passed in urls
   *
   * @default ErrorLevel.WARN
   */
  level?: ErrorLevel;

  /**
   * URL to an XSL stylesheet to include in the XML
   */
  xslUrl?: string;

  /**
   * Receives warnings about invalid index items. Defaults to the console;
   * pass `false` to silence.
   */
  logger?: Logger | false;
}
const defaultStreamOpts: SitemapIndexStreamOptions = {};

/**
 * `SitemapIndexStream` is a Transform stream that takes `IndexItem`s or sitemap URL strings and outputs a stream of sitemap index XML.
 *
 * It automatically handles the XML declaration and the opening and closing tags for the sitemap index.
 *
 * ⚠️ CAUTION: This object is `readable` and must be read (e.g. piped to a file or to /dev/null)
 * before `finish` will be emitted. Failure to read the stream will result in hangs.
 */
export class SitemapIndexStream extends Transform {
  lastmodDateOnly: boolean;
  level: ErrorLevel;
  xslUrl?: string;
  logger: Logger;
  private hasHeadOutput: boolean;

  /**
   * `SitemapIndexStream` is a Transform stream that takes `IndexItem`s or sitemap URL strings and outputs a stream of sitemap index XML.
   *
   * It automatically handles the XML declaration and the opening and closing tags for the sitemap index.
   *
   * ⚠️ CAUTION: This object is `readable` and must be read (e.g. piped to a file or to /dev/null)
   * before `finish` will be emitted. Failure to read the stream will result in hangs.
   */
  constructor(opts = defaultStreamOpts) {
    super({ ...opts, objectMode: true });
    this.hasHeadOutput = false;
    this.lastmodDateOnly = opts.lastmodDateOnly || false;
    this.level = opts.level ?? ErrorLevel.WARN;
    this.logger = resolveLogger(ErrorLevel.WARN, opts.logger);
    if (opts.xslUrl !== undefined) {
      validateXSLUrl(opts.xslUrl);
    }
    this.xslUrl = opts.xslUrl;
  }

  protected warn(...message: Parameters<Console['log']>): void {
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
    this.push(xmlDec + stylesheet + sitemapIndexTagStart);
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
      const url = typeof item === 'string' ? item : item.url;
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
        validateURL(url, 'Sitemap index URL');
      } catch (error) {
        const validationMsg =
          error instanceof Error ? error.message : String(error);
        const err = new Error(`Invalid URL in sitemap index: ${validationMsg}`);
        if (this.level === ErrorLevel.THROW) {
          callback(err);
          return;
        } else {
          this.warn(err.message);
        }
        callback();
        return;
      }

      let lastmod: string | undefined;
      if (typeof item !== 'string' && item.lastmod) {
        try {
          lastmod = new Date(item.lastmod).toISOString();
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

      this.push(otag(IndexTagNames.sitemap));
      this.push(element(IndexTagNames.loc, url));
      if (lastmod) {
        this.push(element(IndexTagNames.lastmod, lastmod));
      }
      this.push(ctag(IndexTagNames.sitemap));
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
 * Callback function type for creating new sitemap streams when the item or byte limit is reached.
 *
 * This function is called by SitemapAndIndexStream to create a new sitemap file when
 * the next item would exceed either the item `limit` or the 50 MB (52,428,800 uncompressed
 * UTF-8 bytes) sitemaps.org size limit.
 *
 * @param i - The zero-based index of the sitemap file being created (0 for first sitemap,
 *            1 for second, etc.)
 * @returns A tuple containing:
 *          - [0]: IndexItem or URL string to add to the sitemap index
 *          - [1]: SitemapStream instance for writing sitemap items
 *          - [2]: WriteStream where the sitemap will be piped (the stream will be
 *                 awaited for 'finish' before creating the next sitemap)
 *
 * If other streams sit between the sitemap and the WriteStream, such as
 * `createGzip()`, connect them with `pipeline()` from `node:stream` rather than
 * `pipe()`, so a failure in any of them also fails the WriteStream.
 *
 * The index item is checked only after this callback returns. If it is
 * rejected, the returned streams are destroyed, but a file the callback has
 * already created stays on disk, so validate the URL (for example with
 * `validateURL`) before opening the file.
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
type getSitemapStreamFunc = (
  i: number
) => [IndexItem | string, SitemapStream, WriteStream];

/**
 * Options for the SitemapAndIndexStream
 *
 * @extends {SitemapIndexStreamOptions}
 */
export interface SitemapAndIndexStreamOptions extends SitemapIndexStreamOptions {
  /**
   * Max number of items in each sitemap XML file.
   *
   * When either this count or the 50 MB (52,428,800 uncompressed UTF-8 bytes)
   * sitemaps.org size limit would be exceeded by the next item, the current
   * sitemap file is closed, a wait for `finish` on the target write stream
   * happens, and a new sitemap file is created.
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
   * The write stream is the destination where the sitemap was piped.
   * SitemapAndIndexStream will wait for the `finish` event on each sitemap's
   * write stream before moving on to the next sitemap. This ensures that the
   * contents of the write stream will be fully written before being used
   * by any following operations (e.g. uploading, reading contents for unit tests).
   *
   * @param i - The index of the sitemap file
   * @returns A tuple containing the index item to be written into the sitemap index, the sitemap stream, and the write stream for the sitemap pipe destination
   */
  getSitemapStream: getSitemapStreamFunc;
}

/**
 * `SitemapAndIndexStream` is a Transform stream that takes in sitemap items,
 * writes them to sitemap files, adds the sitemap files to a sitemap index,
 * and creates new sitemap files whenever the next item would exceed either the
 * item `limit` or 50 MB (52,428,800 uncompressed UTF-8 bytes), whichever comes
 * first.
 *
 * An entry that exceeds 52,428,800 bytes on its own is written to its own
 * sitemap with a warning, or fails the stream at `ErrorLevel.THROW`.
 *
 * It waits for the target stream of the current sitemap file to finish before
 * moving on to the next if the target stream is returned by the `getSitemapStream`
 * callback in the 3rd position of the tuple.
 *
 * ⚠️ CAUTION: This object is `readable` and must be read (e.g. piped to a file or to /dev/null)
 * before `finish` will be emitted. Failure to read the stream will result in hangs.
 */
export class SitemapAndIndexStream extends SitemapIndexStream {
  private sitemapCount: number;
  private getSitemapStream: getSitemapStreamFunc;
  private limit: number;
  private current?: {
    sitemap: SitemapStream;
    target?: WriteStream;
    finished: Promise<void>;
    items: number;
    bytes: number;
    measurer?: ReturnType<typeof getSitemapMeasurer>;
  };

  /**
   * `SitemapAndIndexStream` is a Transform stream that takes in sitemap items,
   * writes them to sitemap files, adds the sitemap files to a sitemap index,
   * and creates new sitemap files whenever the next item would exceed either the
   * item `limit` or 50 MB (52,428,800 uncompressed UTF-8 bytes), whichever comes
   * first.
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
    this.sitemapCount = 0;
    this.getSitemapStream = opts.getSitemapStream;
    this.limit = opts.limit ?? DEFAULT_SITEMAP_ITEM_LIMIT;

    validateLimit(this.limit);
  }

  _transform(
    item: SitemapItemLoose,
    encoding: string,
    callback: TransformCallback
  ): void {
    const current = this.current;
    if (!current) {
      this.startNextSitemapAndWrite(encoding, item, callback);
      return;
    }

    if (
      current.items >= this.limit ||
      (current.measurer !== undefined &&
        current.bytes >= LIMITS.MAX_SITEMAP_BYTES)
    ) {
      this.closeCurrentSitemap().then(
        () => this.startNextSitemapAndWrite(encoding, item, callback),
        callback
      );
      return;
    }

    const { measurer } = current;
    if (!measurer) {
      this.writeChunk(current, item, 0, callback);
      return;
    }

    let rawXml: string;
    let xml: string;
    try {
      rawXml = measurer.serializeRaw(item);
      xml = measurer.declareMissingNamespaces(rawXml);
    } catch (err) {
      current.sitemap.destroy(toError(err));
      callback(toError(err));
      return;
    }
    const entryBytes = Buffer.byteLength(xml);

    if (current.bytes + entryBytes <= LIMITS.MAX_SITEMAP_BYTES) {
      this.writeChunk(
        current,
        { [PRE_SERIALIZED]: xml } as unknown as SitemapItemLoose,
        entryBytes,
        callback
      );
      return;
    }

    const prevSitemap = current.sitemap;
    this.closeCurrentSitemap().then(() => {
      if (this.destroyed) {
        return;
      }
      let next: NonNullable<SitemapAndIndexStream['current']>;
      try {
        next = this.createSitemap(encoding);
      } catch (err) {
        callback(toError(err));
        return;
      }
      this.writeMeasuredToNewSitemap(
        next,
        prevSitemap,
        item,
        rawXml,
        xml,
        entryBytes,
        callback
      );
    }, callback);
  }

  private startNextSitemapAndWrite(
    encoding: string,
    item: SitemapItemLoose,
    callback: TransformCallback
  ): void {
    if (this.destroyed) {
      return;
    }
    let next: NonNullable<SitemapAndIndexStream['current']>;
    try {
      next = this.createSitemap(encoding);
    } catch (err) {
      callback(toError(err));
      return;
    }

    const { measurer } = next;
    if (!measurer) {
      this.writeChunk(next, item, 0, callback);
      return;
    }

    let xml: string;
    try {
      const rawXml = measurer.serializeRaw(item);
      xml = measurer.declareMissingNamespaces(rawXml);
    } catch (err) {
      next.sitemap.destroy(toError(err));
      callback(toError(err));
      return;
    }
    const entryBytes = Buffer.byteLength(xml);
    if (next.bytes + entryBytes > LIMITS.MAX_SITEMAP_BYTES) {
      this.writeOversizedEntry(next, xml, entryBytes, callback);
      return;
    }
    this.writeChunk(
      next,
      { [PRE_SERIALIZED]: xml } as unknown as SitemapItemLoose,
      entryBytes,
      callback
    );
  }

  private writeMeasuredToNewSitemap(
    next: NonNullable<SitemapAndIndexStream['current']>,
    prevSitemap: SitemapStream,
    item: SitemapItemLoose,
    rawXml: string,
    prevXml: string,
    prevBytes: number,
    callback: TransformCallback
  ): void {
    const { measurer } = next;
    if (!measurer) {
      this.writeChunk(next, item, 0, callback);
      return;
    }

    let xml: string;
    let entryBytes: number;
    if (
      next.sitemap.hostname === prevSitemap.hostname &&
      next.sitemap.lastmodDateOnly === prevSitemap.lastmodDateOnly
    ) {
      xml = measurer.declareMissingNamespaces(rawXml);
      entryBytes = xml === prevXml ? prevBytes : Buffer.byteLength(xml);
    } else {
      try {
        const reRendered = measurer.serializeRaw(item, ErrorLevel.SILENT);
        xml = measurer.declareMissingNamespaces(reRendered);
      } catch (err) {
        callback(toError(err));
        return;
      }
      entryBytes = Buffer.byteLength(xml);
    }

    if (next.bytes + entryBytes > LIMITS.MAX_SITEMAP_BYTES) {
      this.writeOversizedEntry(next, xml, entryBytes, callback);
      return;
    }
    this.writeChunk(
      next,
      { [PRE_SERIALIZED]: xml } as unknown as SitemapItemLoose,
      entryBytes,
      callback
    );
  }

  private writeOversizedEntry(
    current: NonNullable<SitemapAndIndexStream['current']>,
    xml: string,
    entryBytes: number,
    callback: TransformCallback
  ): void {
    const totalBytes = current.bytes + entryBytes;
    const message = `Sitemap entry produces a ${totalBytes}-byte sitemap, exceeding the ${LIMITS.MAX_SITEMAP_BYTES}-byte limit`;
    if (this.level === ErrorLevel.THROW) {
      callback(new RangeError(message));
      return;
    }
    this.warn(message);
    this.writeChunk(
      current,
      { [PRE_SERIALIZED]: xml } as unknown as SitemapItemLoose,
      entryBytes,
      callback
    );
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

  private writeChunk(
    current: NonNullable<SitemapAndIndexStream['current']>,
    chunk: SitemapItemLoose,
    entryBytes: number,
    callback: TransformCallback
  ): void {
    let writable: boolean;
    try {
      writable = current.sitemap.write(chunk);
    } catch (err) {
      callback(toError(err));
      return;
    }
    current.items++;
    current.bytes += entryBytes;
    if (!writable) {
      current.sitemap.once('drain', callback);
    } else {
      process.nextTick(callback);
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
    encoding: string
  ): NonNullable<SitemapAndIndexStream['current']> {
    const sitemapIndex = this.sitemapCount;
    let result: ReturnType<getSitemapStreamFunc>;

    try {
      result = this.getSitemapStream(sitemapIndex);
    } catch (err) {
      throw new Error(
        `getSitemapStream callback threw an error for index ${sitemapIndex}: ${errorMessage(err)}`,
        { cause: err }
      );
    }

    if (!Array.isArray(result) || result.length !== 3) {
      throw new Error(
        `getSitemapStream must return a 3-element array [IndexItem | string, SitemapStream, WriteStream], got: ${typeof result}`
      );
    }

    const [idxItem, sitemap, target] = result;
    let measurer: ReturnType<typeof getSitemapMeasurer>;
    let bytes = 0;
    try {
      this.addToIndex(idxItem, sitemap, target, encoding);
      measurer = getSitemapMeasurer(sitemap);
      if (measurer) {
        bytes = measurer.prepare();
      }
    } catch (err) {
      for (const stream of [sitemap, target]) {
        if (typeof stream?.destroy === 'function') {
          stream.destroy();
        }
      }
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
    this.sitemapCount++;
    const current = {
      sitemap,
      target,
      finished: finishedBoth,
      items: 0,
      bytes,
      measurer,
    };
    this.current = current;

    return current;
  }

  private addToIndex(
    idxItem: IndexItem | string,
    sitemap: SitemapStream,
    target: WriteStream | undefined,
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
        'getSitemapStream must return a WriteStream or undefined as the third element'
      );
    }

    let indexItemError: Error | null | undefined;
    super._transform(idxItem, encoding, (err) => {
      indexItemError = err;
    });
    if (indexItemError) {
      throw indexItemError;
    }
  }
}
