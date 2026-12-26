import {
  Transform,
  type TransformOptions,
  type TransformCallback,
  Readable,
  Writable,
  pipeline,
} from 'node:stream';
import {
  type SitemapItemLoose,
  ErrorLevel,
  type ErrorHandler,
  type Logger,
  type NSArgs,
} from './types.js';
import { normalizeURL, toError } from './utils.js';
import { resolveLogger, loggingErrorHandler } from './logger.js';
import {
  validateCustomNamespaces,
  validateSMIOptions,
  validateURL,
  validateXSLUrl,
} from './validation.js';
import { sitemapItemToXML } from './sitemap-item-stream.js';
import { EmptyStream } from './errors.js';
import {
  NAMESPACE_PREFIXES,
  NAMESPACES,
  SITEMAP_NAMESPACE_URI,
} from './constants.js';

const xmlDec = '<?xml version="1.0" encoding="UTF-8"?>';
export const stylesheetInclude = (url: string): string => {
  const safe = url
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<?xml-stylesheet type="text/xsl" href="${safe}"?>`;
};
const urlsetTagStart = `<urlset xmlns="${SITEMAP_NAMESPACE_URI}"`;

const hasTagWithPrefix = (xml: string, prefix: string): boolean =>
  xml.includes(`<${prefix}:`);

const getURLSetNs = (xmlns: NSArgs, xslURL?: string): string => {
  let ns = xmlDec;
  if (xslURL) {
    ns += stylesheetInclude(xslURL);
  }

  ns += urlsetTagStart;

  for (const prefix of NAMESPACE_PREFIXES) {
    if (xmlns[prefix]) {
      ns += ` ${NAMESPACES[prefix]}`;
    }
  }

  if (xmlns.custom) {
    validateCustomNamespaces(xmlns);
    ns += ' ' + xmlns.custom.join(' ');
  }

  return ns + '>';
};

export const closetag = '</urlset>';

export const PRE_SERIALIZED = Symbol('preSerialized');

interface PreSerializedItem {
  [PRE_SERIALIZED]: string;
}

interface SitemapMeasurer {
  prepare(): number;
  serializeRaw(item: SitemapItemLoose | string, level?: ErrorLevel): string;
  declareMissingNamespaces(urlXML: string): string;
}

const sitemapMeasurers = new WeakMap<SitemapStream, SitemapMeasurer>();

function isPreSerialized(item: unknown): item is PreSerializedItem {
  return typeof item === 'object' && item !== null && PRE_SERIALIZED in item;
}

export function getSitemapMeasurer(
  sitemap: unknown
): SitemapMeasurer | undefined {
  if (
    !(sitemap instanceof SitemapStream) ||
    sitemap.hasHeadOutput ||
    sitemap.writableLength > 0
  ) {
    return undefined;
  }
  const proto = Object.getPrototypeOf(sitemap);
  if (
    proto.write !== SitemapStream.prototype.write ||
    proto._write !== SitemapStream.prototype._write ||
    proto._transform !== SitemapStream.prototype._transform ||
    proto._flush !== SitemapStream.prototype._flush ||
    Reflect.get(proto, 'itemXML') !==
      Reflect.get(SitemapStream.prototype, 'itemXML') ||
    Reflect.get(proto, 'headXML') !==
      Reflect.get(SitemapStream.prototype, 'headXML') ||
    Object.hasOwn(sitemap, 'write') ||
    Object.hasOwn(sitemap, '_write') ||
    Object.hasOwn(sitemap, '_transform') ||
    Object.hasOwn(sitemap, '_flush') ||
    Object.hasOwn(sitemap, 'itemXML') ||
    Object.hasOwn(sitemap, 'headXML')
  ) {
    return undefined;
  }
  return sitemapMeasurers.get(sitemap);
}
export interface SitemapStreamOptions extends TransformOptions {
  hostname?: string;
  level?: ErrorLevel;
  lastmodDateOnly?: boolean;
  xmlns?: NSArgs;
  xslUrl?: string;
  errorHandler?: ErrorHandler;
  /**
   * Receives validation warnings. Defaults to the console; pass `false` to
   * silence. Ignored for validation when `errorHandler` is given.
   */
  logger?: Logger | false;
}
const defaultXMLNS: NSArgs = {
  news: true,
  xhtml: true,
  image: true,
  video: true,
};
const defaultStreamOpts: SitemapStreamOptions = {
  xmlns: defaultXMLNS,
};
/**
 * A [Transform](https://nodejs.org/api/stream.html#stream_implementing_a_transform_stream)
 * for turning a
 * [Readable stream](https://nodejs.org/api/stream.html#stream_readable_streams)
 * of either [SitemapItemOptions](#sitemap-item-options) or url strings into a
 * Sitemap. The readable stream it transforms **must** be in object mode.
 *
 * @param {string} [opts.hostname] - Base URL for relative paths. Must use http:// or https:// protocol
 * @param {ErrorLevel} [opts.level=ErrorLevel.WARN] - Error handling level (SILENT, WARN, or THROW)
 * @param {boolean} [opts.lastmodDateOnly=false] - Format lastmod as date only (YYYY-MM-DD)
 * @param {NSArgs} [opts.xmlns] - Control which XML namespaces to include in output
 * @param {string} [opts.xslUrl] - URL to XSL stylesheet for sitemap display. Must use http:// or https://
 * @param {ErrorHandler} [opts.errorHandler] - Custom error handler function
 *
 * @throws {InvalidHostnameError} If hostname is provided but invalid (non-http(s), malformed, or >2048 chars)
 * @throws {InvalidXSLUrlError} If xslUrl is provided but invalid (non-http(s), malformed, >2048 chars, or contains malicious content)
 * @throws {Error} If xmlns.custom contains invalid namespace declarations
 *
 * @example
 * ```typescript
 * const stream = new SitemapStream({
 *   hostname: 'https://example.com',
 *   level: ErrorLevel.THROW
 * });
 * stream.write({ url: '/page', changefreq: 'daily' });
 * stream.end();
 * ```
 *
 * @security
 * - Hostname and xslUrl are validated to prevent URL injection attacks
 * - Custom namespaces are validated to prevent XML injection
 * - All URLs are normalized and validated before output
 * - XML content is properly escaped to prevent injection
 */
export class SitemapStream extends Transform {
  hostname?: string;
  level: ErrorLevel;
  hasHeadOutput: boolean;
  xmlns: NSArgs;
  xslUrl?: string;
  errorHandler: ErrorHandler;
  logger: Logger;
  /**
   * @deprecated Use `xmlns`
   */
  get xmlNS(): NSArgs {
    return this.xmlns;
  }

  set xmlNS(value: NSArgs) {
    this.xmlns = value;
  }

  private undeclaredPrefixes: typeof NAMESPACE_PREFIXES = [];
  private preparedHead?: string;

  lastmodDateOnly: boolean;
  constructor(opts = defaultStreamOpts) {
    super({ ...opts, objectMode: true });

    if (opts.hostname !== undefined) {
      validateURL(opts.hostname, 'hostname');
    }

    if (opts.xslUrl !== undefined) {
      validateXSLUrl(opts.xslUrl);
    }

    this.hasHeadOutput = false;
    this.hostname = opts.hostname;
    this.level = opts.level || ErrorLevel.WARN;
    this.logger = resolveLogger(ErrorLevel.WARN, opts.logger);
    this.errorHandler =
      opts.errorHandler ??
      loggingErrorHandler((level, ...message) =>
        this.logger(level, ...message)
      );
    this.lastmodDateOnly = opts.lastmodDateOnly || false;
    this.xmlns = opts.xmlns || defaultXMLNS;
    if (this.xmlns.custom) {
      validateCustomNamespaces(this.xmlns);
    }
    this.xslUrl = opts.xslUrl;
    sitemapMeasurers.set(this, {
      prepare: () => {
        const head = this.buildHead();
        this.preparedHead = head;
        return Buffer.byteLength(head) + closetag.length;
      },
      serializeRaw: (item, level = this.level) =>
        this.serializeRawItem(item, level),
      declareMissingNamespaces: (urlXML) =>
        this.declareMissingNamespaces(urlXML),
    });
  }

  private buildHead(): string {
    const { xmlns } = this;
    const head = getURLSetNs(xmlns, this.xslUrl);
    this.undeclaredPrefixes = NAMESPACE_PREFIXES.filter(
      (p) =>
        !xmlns[p] && !xmlns.custom?.some((ns) => ns.startsWith(`xmlns:${p}=`))
    );
    return head;
  }

  protected headXML(): string {
    this.hasHeadOutput = true;
    if (this.preparedHead !== undefined) {
      const head = this.preparedHead;
      this.preparedHead = undefined;
      return head;
    }
    return this.buildHead();
  }

  private declareMissingNamespaces(urlXML: string): string {
    const missing = this.undeclaredPrefixes.filter((p) =>
      hasTagWithPrefix(urlXML, p)
    );
    if (!missing.length) return urlXML;
    const declarations = missing.map((p) => ` ${NAMESPACES[p]}`).join('');
    return `<url${declarations}${urlXML.slice('<url'.length)}`;
  }

  private serializeRawItem(
    item: SitemapItemLoose | string,
    level: ErrorLevel = this.level
  ): string {
    return sitemapItemToXML(
      validateSMIOptions(
        normalizeURL(item, this.hostname, this.lastmodDateOnly),
        level,
        this.errorHandler
      )
    );
  }

  /**
   * The XML of one entry, after the head if `headXML` hasn't been called yet.
   * @throws If the entry can't be normalized or serialized, or is invalid at
   * `ErrorLevel.THROW`
   */
  protected itemXML(item: SitemapItemLoose | string): string {
    const xml = this.serializeRawItem(item);
    const head = this.hasHeadOutput ? '' : this.headXML();
    return head + this.declareMissingNamespaces(xml);
  }

  _transform(
    item: SitemapItemLoose,
    encoding: string,
    callback: TransformCallback
  ): void {
    let xml: string;
    try {
      if (isPreSerialized(item)) {
        const head = this.hasHeadOutput ? '' : this.headXML();
        xml = head + item[PRE_SERIALIZED];
      } else {
        xml = this.itemXML(item);
      }
    } catch (err) {
      callback(toError(err));
      return;
    }
    callback(null, xml);
  }

  _flush(cb: TransformCallback): void {
    if (!this.hasHeadOutput) {
      this.push(this.headXML());
    }
    this.push(closetag);
    cb();
  }
}

/**
 * Converts a readable stream into a promise that resolves with the concatenated data from the stream.
 *
 * The function listens for 'data' events from the stream, and when the stream ends, it resolves the promise with the concatenated data. If an error occurs while reading from the stream, the promise is rejected with the error.
 *
 * ⚠️ CAUTION: This function should not generally be used in production / when writing to files as it holds a copy of the entire file contents in memory until finished.
 *
 * @returns {Promise<Buffer>} A promise that resolves with the concatenated data from the stream as a Buffer, or rejects with an error if one occurred while reading from the stream. If the stream is empty, the promise is rejected with an EmptyStream error.
 * @throws {EmptyStream} If the stream is empty.
 */
export function streamToPromise(stream: Readable): Promise<Buffer> {
  return new Promise((resolve, reject): void => {
    const drain: Buffer[] = [];
    const sink = new Writable({
      write(chunk, enc, next): void {
        drain.push(chunk);
        next();
      },
    });

    // The pipeline() callback also waits for close, which some streams never
    // emit
    sink.on('finish', () => {
      if (!drain.length) {
        reject(new EmptyStream());
      } else {
        resolve(Buffer.concat(drain));
      }
    });

    pipeline(stream, sink, (err) => {
      if (err) {
        reject(err);
      }
    });
  });
}
