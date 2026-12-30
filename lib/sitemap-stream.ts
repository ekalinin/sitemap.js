import {
  Transform,
  type TransformOptions,
  type TransformCallback,
  Readable,
  Writable,
  pipeline,
} from 'node:stream';
import {
  type SitemapItem,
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
  LIMITS,
  NAMESPACE_PREFIXES,
  NAMESPACES,
  SITEMAP_NAMESPACE_URI,
} from './constants.js';

// Keyed by symbols, so that a subclass can have a field with the same name.
// `#private` members would do that too, but they fail behind a Proxy.
const kUndeclaredPrefixes = Symbol('undeclaredPrefixes');
const kItemCount = Symbol('itemCount');
const kDeclareMissingNamespaces = Symbol('declareMissingNamespaces');
const kChecked = Symbol('checked');
const kHeadIfFirst = Symbol('headIfFirst');
const kRenderedXML = Symbol('renderedXML');
const kCountItem = Symbol('countItem');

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

export class RenderedEntry {
  constructor(
    readonly item: SitemapItemLoose,
    readonly smi: SitemapItem,
    readonly xml: string,
    readonly hostname: string | undefined,
    readonly lastmodDateOnly: boolean
  ) {}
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

  private [kUndeclaredPrefixes]: typeof NAMESPACE_PREFIXES = [];
  private [kItemCount] = 0;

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
  }

  protected headXML(): string {
    this.hasHeadOutput = true;
    const { xmlns } = this;
    const head = getURLSetNs(xmlns, this.xslUrl);
    this[kUndeclaredPrefixes] = findUndeclaredPrefixes(xmlns);
    return head;
  }

  private [kDeclareMissingNamespaces](urlXML: string): string {
    const declarations = missingDeclarations(urlXML, this[kUndeclaredPrefixes]);
    if (!declarations) return urlXML;
    return `<url${declarations}${urlXML.slice('<url'.length)}`;
  }

  /**
   * The XML of one entry, after the head if `headXML` hasn't been called yet.
   * @throws If the entry can't be normalized or serialized, or is invalid at
   * `ErrorLevel.THROW`
   */
  protected itemXML(item: SitemapItemLoose | string): string {
    const smi = normalizeURL(item, this.hostname, this.lastmodDateOnly);
    const xml = sitemapItemToXML(this[kChecked](smi));
    return this[kHeadIfFirst]() + this[kDeclareMissingNamespaces](xml);
  }

  private [kChecked](smi: SitemapItem): SitemapItem {
    return validateSMIOptions(smi, this.level, this.errorHandler);
  }

  private [kHeadIfFirst](): string {
    return this.hasHeadOutput ? '' : this.headXML();
  }

  private [kRenderedXML](entry: RenderedEntry): string {
    const isCurrent =
      entry.hostname === this.hostname &&
      entry.lastmodDateOnly === this.lastmodDateOnly;
    if (!isCurrent) return this.itemXML(entry.item);
    this[kChecked](entry.smi);
    return this[kHeadIfFirst]() + this[kDeclareMissingNamespaces](entry.xml);
  }

  // A separate method because the same code in _transform takes 2% more CPU time
  private [kCountItem](): void {
    this[kItemCount]++;
    if (
      this[kItemCount] === LIMITS.MAX_SITEMAP_ITEM_LIMIT + 1 &&
      this.level !== ErrorLevel.SILENT
    ) {
      this.errorHandler(
        new RangeError(
          `Sitemap exceeds maximum of ${LIMITS.MAX_SITEMAP_ITEM_LIMIT} URLs. Use SitemapAndIndexStream or writeSitemap to split across multiple sitemaps.`
        ),
        this.level
      );
    }
  }

  _transform(
    item: SitemapItemLoose,
    encoding: string,
    callback: TransformCallback
  ): void {
    let xml: string;
    try {
      xml =
        item instanceof RenderedEntry
          ? this[kRenderedXML](item)
          : this.itemXML(item);
      this[kCountItem]();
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

function findUndeclaredPrefixes(xmlns: NSArgs) {
  return NAMESPACE_PREFIXES.filter(
    (p) =>
      !xmlns[p] && !xmlns.custom?.some((ns) => ns.startsWith(`xmlns:${p}=`))
  );
}

function missingDeclarations(
  urlXML: string,
  undeclared: ReturnType<typeof findUndeclaredPrefixes>
): string {
  return undeclared
    .filter((p) => hasTagWithPrefix(urlXML, p))
    .map((p) => ` ${NAMESPACES[p]}`)
    .join('');
}

const ENTRY_METHODS = [
  'write',
  '_write',
  '_writev',
  '_transform',
  '_construct',
  'itemXML',
] as const;

export function usesOwnEntryMethods(sitemap: SitemapStream): boolean {
  return (
    sitemap instanceof SitemapStream &&
    ENTRY_METHODS.every(
      (name) => sitemap[name] === SitemapStream.prototype[name]
    )
  );
}

export function measureHead({ xmlns, xslUrl }: SitemapStream): number {
  try {
    return Buffer.byteLength(getURLSetNs(xmlns, xslUrl));
  } catch {
    return 0;
  }
}

export function renderAhead(
  sitemap: SitemapStream,
  item: SitemapItemLoose
): { chunk: RenderedEntry; bytes: number } | undefined {
  try {
    const { hostname, lastmodDateOnly } = sitemap;
    const smi = normalizeURL(item, hostname, lastmodDateOnly);
    const xml = sitemapItemToXML(smi);
    const undeclared = findUndeclaredPrefixes(sitemap.xmlns);
    const bytes = Buffer.byteLength(xml + missingDeclarations(xml, undeclared));
    return {
      chunk: new RenderedEntry(item, smi, xml, hostname, lastmodDateOnly),
      bytes,
    };
  } catch {
    return undefined;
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
