import { SAXParser, type QualifiedAttribute, type QualifiedTag } from 'sax';
import { type Readable, Transform, type TransformCallback } from 'node:stream';
import {
  type Logger,
  type SaxParserStreamConfig,
  type SaxParserStreamOptions,
  ErrorLevel,
} from './types.js';
import { isValidMaxEntries } from './validation.js';
import { LIMITS, PREFIX_BY_NAMESPACE_URI } from './constants.js';
import { createCharDataBuffer } from './utils.js';
import { resolveLogger } from './logger.js';

// Keyed by symbols, so that a subclass can have a field with the same name.
// `#private` members would do that too, but they fail behind a Proxy.
const kSaxParser = Symbol('saxParser');

export function resolveTagName(tag: QualifiedTag): string {
  const { name, uri, local } = tag;
  if (!uri) {
    return name;
  }
  const prefix = PREFIX_BY_NAMESPACE_URI.get(uri);
  // sax drops the end of a name that has two colons, so <s:loc:x> has local "loc"
  const isWholeName = name === (tag.prefix ? `${tag.prefix}:${local}` : local);
  // Leave the URI out: a document writes it once, but this runs for every tag
  return prefix === undefined || !isWholeName
    ? `{unrecognized}${name}`
    : `${prefix}${local}`;
}

export abstract class SaxParserStream<T> extends Transform {
  level: ErrorLevel;
  logger: Logger;
  /**
   * Errors encountered during parsing, capped at LIMITS.MAX_PARSER_ERRORS entries
   * to prevent memory DoS from malformed XML (BB-03).
   * Use errorCount for the total number of errors regardless of the cap.
   */
  errors: Error[];
  /** Total number of errors seen, including those beyond the stored cap. */
  errorCount: number;
  /** Number of entries emitted or dropped past `maxEntries` */
  entryCount: number;
  private [kSaxParser]: SAXParser<true>;
  private maxEntries: number;
  private overflowMessage: (maxEntries: number) => string;

  constructor(opts: SaxParserStreamOptions, config: SaxParserStreamConfig) {
    super({ ...opts, objectMode: true });
    this.errors = [];
    this.errorCount = 0;
    this.entryCount = 0;
    this.overflowMessage = config.overflowMessage;
    this.maxEntries = opts.maxEntries ?? LIMITS.MAX_SITEMAP_ITEM_LIMIT;
    if (!isValidMaxEntries(this.maxEntries)) {
      throw new Error(
        `maxEntries must be a non-negative integer or Infinity, got ${this.maxEntries}`
      );
    }
    this.level = opts.level || ErrorLevel.WARN;
    this.logger = resolveLogger(this.level, opts.logger);
    // No onerror handler: in strict mode write() and close() then throw, which
    // _transform and _flush turn into a stream error.
    this[kSaxParser] = new SAXParser(true, {
      xmlns: true,
      strictEntities: true,
      // No sax trim: it trims each text chunk separately, dropping whitespace
      // between text and CDATA. The char-data buffer trims the joined value.
      trim: false,
    });

    const charData = createCharDataBuffer({
      onText: (tag, text): void => this.onCharData(tag, text),
      onOverflow: (msg): void => {
        this.report('warn', msg);
      },
    });
    const openTags: string[] = [];

    this[kSaxParser].onopentag = (tag): void => {
      const name = resolveTagName(tag);
      openTags.push(name);
      charData.openTag(name);
      this.beforeAttributes(name);

      // Not onattribute, which sax calls before it reports the tag's namespace
      for (const attr of Object.values(tag.attributes)) {
        if (attr.name !== 'xmlns' && !attr.name.startsWith('xmlns:')) {
          this.onAttribute(name, attr);
        }
      }
      if (!config.isKnownTag(name)) {
        this.logger('warn', 'unhandled tag', name);
        this.err(`unhandled tag: ${name}`);
      }
      this.onOpenTag(tag, name);
    };
    this[kSaxParser].ontext = charData.append;
    this[kSaxParser].oncdata = charData.append;

    this[kSaxParser].onclosetag = (tag): void => {
      charData.closeTag();
      this.onCloseTag(openTags.pop() ?? tag);
    };
  }

  /** The first parse error, or null if there has been none */
  get error(): Error | null {
    return this.errors[0] ?? null;
  }

  /** Called for each opening tag, before `onAttribute` and `onOpenTag` */
  protected beforeAttributes(tag: string): void {}
  protected onOpenTag(tag: QualifiedTag, resolvedName?: string): void {}
  protected abstract onCharData(tag: string, text: string): void;
  protected abstract onAttribute(tag: string, attr: QualifiedAttribute): void;
  protected abstract onCloseTag(tag: string): void;

  protected emitEntry(item: T): void {
    this.entryCount++;
    if (this.entryCount > this.maxEntries) {
      if (this.entryCount === this.maxEntries + 1) {
        const msg = this.overflowMessage(this.maxEntries);
        this.err(msg);
        if (!this.emit('maxEntriesExceeded', this.maxEntries)) {
          this.logger('error', msg);
        }
      }
    } else {
      this.push(item);
    }
  }

  _transform(
    data: string | Uint8Array,
    encoding: string,
    callback: TransformCallback
  ): void {
    try {
      this[kSaxParser].write(data);
      process.nextTick(() =>
        callback(this.level === ErrorLevel.THROW ? this.error : null)
      );
    } catch (error) {
      callback(error as Error);
    }
  }

  _flush(callback: TransformCallback): void {
    if (this.entryCount > this.maxEntries) {
      callback();
      return;
    }
    try {
      this[kSaxParser].close();
      callback();
    } catch (error) {
      callback(error as Error);
    }
  }

  protected report(level: Parameters<Logger>[0], msg: string): void {
    this.logger(level, msg);
    this.err(msg);
  }

  protected err(msg: string): void {
    this.errorCount++;
    if (this.errors.length < LIMITS.MAX_PARSER_ERRORS) {
      this.errors.push(new Error(msg));
    }
  }
}

export function collectEntries<T>(
  xml: Readable,
  parser: SaxParserStream<T>,
  onOverflow: (maxEntries: number) => Error | void
): Promise<T[]> {
  return new Promise((resolve, reject): void => {
    const items: T[] = [];
    let settled = false;
    const settle = (error?: Error | null): void => {
      if (settled) return;
      settled = true;
      if (error) {
        reject(error);
      } else {
        resolve(items);
      }
    };

    xml.on('error', (error: Error): void => {
      settle(error);
      parser.destroy();
    });

    parser.once('maxEntriesExceeded', (max: number): void => {
      xml.unpipe(parser);
      xml.destroy();
      const error = onOverflow(max);
      if (error) {
        settle(error);
        parser.destroy();
      } else {
        parser.end();
      }
    });

    parser
      .on('data', (item: T): void => {
        if (!settled) items.push(item);
      })
      .on('end', (): void => settle())
      .on('error', (error: Error): void => settle(error));

    // eslint-disable-next-line no-restricted-syntax -- the listener above handles the error, and pipeline() would discard parsed entries when the cap stops xml
    xml.pipe(parser);
  });
}
