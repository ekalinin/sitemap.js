import {
  Transform,
  type TransformOptions,
  type TransformCallback,
  Readable,
  Writable,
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
import { NAMESPACE_PREFIXES, NAMESPACES } from './constants.js';

// Re-export NSArgs for backward compatibility
export type { NSArgs };

const xmlDec = '<?xml version="1.0" encoding="UTF-8"?>';
export const stylesheetInclude = (url: string): string => {
  const safe = url
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<?xml-stylesheet type="text/xsl" href="${safe}"?>`;
};
const urlsetTagStart =
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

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
 * @param {SitemapStreamOptions} opts - Configuration options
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

  /** Built-in prefixes that the written `<urlset>` doesn't declare */
  private undeclaredPrefixes: typeof NAMESPACE_PREFIXES = [];

  lastmodDateOnly: boolean;
  constructor(opts = defaultStreamOpts) {
    opts.objectMode = true;
    super(opts);

    // Validate hostname if provided
    if (opts.hostname !== undefined) {
      validateURL(opts.hostname, 'hostname');
    }

    // Validate xslUrl if provided
    if (opts.xslUrl !== undefined) {
      validateXSLUrl(opts.xslUrl);
    }

    this.hasHeadOutput = false;
    this.hostname = opts.hostname;
    this.level = opts.level || ErrorLevel.WARN;
    // Resolve without the level: `level` is a public field that callers may
    // change after construction. validateSMIOptions receives the current
    // level on every item and skips logging at SILENT.
    this.logger = resolveLogger(ErrorLevel.WARN, opts.logger);
    // Read this.logger at call time so reassigning it later takes effect
    this.errorHandler =
      opts.errorHandler ??
      loggingErrorHandler((level, ...message) =>
        this.logger(level, ...message)
      );
    this.lastmodDateOnly = opts.lastmodDateOnly || false;
    this.xmlns = opts.xmlns || defaultXMLNS;
    // Fail at construction, like an invalid hostname, rather than on the
    // first write
    if (this.xmlns.custom) {
      validateCustomNamespaces(this.xmlns);
    }
    this.xslUrl = opts.xslUrl;
  }

  private headXML(): string {
    this.hasHeadOutput = true;
    const { xmlns } = this;
    const head = getURLSetNs(xmlns, this.xslUrl);
    this.undeclaredPrefixes = NAMESPACE_PREFIXES.filter(
      (p) =>
        !xmlns[p] && !xmlns.custom?.some((ns) => ns.startsWith(`xmlns:${p}=`))
    );
    return head;
  }

  /**
   * Declares, on the `<url>` itself, each namespace that the item uses but the
   * `xmlns` option turned off. Without a declaration the file is invalid.
   */
  private declareMissingNamespaces(urlXML: string): string {
    // "<" is escaped in values, so a match is always a tag
    const missing = this.undeclaredPrefixes.filter((p) =>
      urlXML.includes(`<${p}:`)
    );
    if (!missing.length) return urlXML;
    const declarations = missing.map((p) => ` ${NAMESPACES[p]}`).join('');
    return `<url${declarations}${urlXML.slice('<url'.length)}`;
  }

  _transform(
    item: SitemapItemLoose,
    encoding: string,
    callback: TransformCallback
  ): void {
    // Report every failure (an invalid item at ErrorLevel.THROW, an item
    // normalizeURL rejects, one that can't be serialized) as a stream error.
    // Thrown here, it would escape write(), and crash the process when the
    // stream is piped.
    let xml: string;
    try {
      xml = sitemapItemToXML(
        validateSMIOptions(
          normalizeURL(item, this.hostname, this.lastmodDateOnly),
          this.level,
          this.errorHandler
        )
      );
      const head = this.hasHeadOutput ? '' : this.headXML();
      xml = head + this.declareMissingNamespaces(xml);
    } catch (err) {
      callback(toError(err));
      return;
    }
    callback(null, xml);
  }

  _flush(cb: TransformCallback): void {
    // With no items, still emit a well-formed (empty) urlset, as
    // SitemapIndexStream does for an empty index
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
 * @param {Readable} stream - The readable stream to convert to a promise.
 * @returns {Promise<Buffer>} A promise that resolves with the concatenated data from the stream as a Buffer, or rejects with an error if one occurred while reading from the stream. If the stream is empty, the promise is rejected with an EmptyStream error.
 * @throws {EmptyStream} If the stream is empty.
 */
export function streamToPromise(stream: Readable): Promise<Buffer> {
  return new Promise((resolve, reject): void => {
    const drain: Buffer[] = [];
    stream
      // Error propagation is not automatic
      // Bubble up errors on the read stream
      .on('error', reject)
      .pipe(
        new Writable({
          write(chunk, enc, next): void {
            drain.push(chunk);
            next();
          },
        })
      )
      // This bubbles up errors when writing to the internal buffer
      // This is unlikely to happen, but we have this for completeness
      .on('error', reject)
      .on('finish', () => {
        if (!drain.length) {
          reject(new EmptyStream());
        } else {
          resolve(Buffer.concat(drain));
        }
      });
  });
}
