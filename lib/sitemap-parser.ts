import type { QualifiedAttribute, QualifiedTag } from 'sax';
import { Readable, Transform, type TransformCallback } from 'node:stream';
import { TagNames } from './types.js';
import type {
  SitemapItem,
  VideoItem,
  Img,
  LinkItem,
  NewsItem,
  StringObj,
  XMLToSitemapItemStreamOptions,
  ObjectStreamToJSONOptions,
} from './types.js';
import {
  isValidChangeFreq,
  isValidPriority,
  isValidISODate,
  getURLError,
} from './validation.js';
import { LIMITS } from './constants.js';
import {
  IMAGE_FIELDS,
  NEWS_FIELDS,
  PUBLICATION_FIELDS,
  VIDEO_FIELDS,
} from './item-fields.js';
import { SaxParserStream, collectEntries } from './sax-parser-stream.js';

const FIELDS_BY_TAG = new Map(
  [...VIDEO_FIELDS, ...IMAGE_FIELDS, ...PUBLICATION_FIELDS, ...NEWS_FIELDS].map(
    (row) => [row.tag as string, row]
  )
);

// eslint-disable-next-line no-restricted-syntax -- knows the tags of this format only, so it stays with its parser
function isValidTagName(tagName: string): tagName is TagNames {
  // This only works because the enum name and value are the same
  return tagName in TagNames;
}

function getAttrValue(
  attr: string | { value: string } | undefined
): string | undefined {
  if (!attr) return undefined;
  return typeof attr === 'string' ? attr : attr.value;
}

function tagTemplate(): SitemapItem {
  return {
    img: [],
    video: [],
    links: [],
    url: '',
  };
}

function videoTemplate(): VideoItem {
  return {
    tag: [],
    thumbnail_loc: '',
    title: '',
    description: '',
  };
}

const imageTemplate: Img = {
  url: '',
};

const linkTemplate: LinkItem = {
  lang: '',
  url: '',
};

function newsTemplate(): NewsItem {
  return {
    publication: { name: '', language: '' },
    publication_date: '',
    title: '',
  };
}

export type { XMLToSitemapItemStreamOptions };
const defaultStreamOpts: XMLToSitemapItemStreamOptions = {};

// TODO does this need to end with `options`
/**
 * Takes a stream of xml and transforms it into a stream of SitemapItems
 * Use this to parse existing sitemaps into config options compatible with this library
 *
 * Emits `'maxEntriesExceeded'` (with the cap) once, when the first `<url>` past
 * `maxEntries` is seen. If nothing listens for that event, the stream logs the
 * overflow through its logger instead.
 */
export class XMLToSitemapItemStream extends SaxParserStream<SitemapItem> {
  private currentItem: SitemapItem = tagTemplate();
  private currentVideo: VideoItem = videoTemplate();
  private currentImage: Img = { ...imageTemplate };
  private currentLink: LinkItem = { ...linkTemplate };
  private dontpushCurrentLink = false;
  private warn = (message: string): void => this.report('warn', message);

  constructor(opts = defaultStreamOpts) {
    super(opts, {
      isKnownTag: isValidTagName,
      overflowMessage: (max) => `Sitemap exceeds maximum of ${max} URLs`,
    });
  }

  /**
   * Number of `<url>` entries seen, including any past `maxEntries`
   * @deprecated Use entryCount
   */
  get urlCount(): number {
    return this.entryCount;
  }

  protected onOpenTag(tag: QualifiedTag): void {
    if (tag.name.startsWith('news:') && !this.currentItem.news) {
      this.currentItem.news = newsTemplate();
    }
    if (tag.name === 'xhtml:link') {
      // SAX returns attributes as objects with {name, value, prefix, local, uri}
      // Check if required attributes exist and have values
      const rel = getAttrValue(tag.attributes.rel);
      const href = getAttrValue(tag.attributes.href);
      const hreflang = getAttrValue(tag.attributes.hreflang);

      if (!rel || !href) {
        this.report(
          'warn',
          'xhtml:link missing required rel or href attribute'
        );
        // Without a target there is no link to keep
        this.dontpushCurrentLink = true;
        return;
      }

      if (rel === 'alternate' && hreflang) {
        this.currentLink.url = href;
        this.currentLink.lang = hreflang;
      } else if (rel === 'alternate') {
        this.dontpushCurrentLink = true;
        this.currentItem.androidLink = href;
      } else if (rel === 'amphtml') {
        this.dontpushCurrentLink = true;
        this.currentItem.ampLink = href;
      } else {
        // An unsupported rel leaves currentLink empty, so don't push it
        this.dontpushCurrentLink = true;
        this.logger('log', 'unhandled attr for xhtml:link', tag.attributes);
        this.err(
          `unhandled attr for xhtml:link ${JSON.stringify(tag.attributes)}`
        );
      }
    }
  }

  protected onCharData(tag: string, text: string): void {
    switch (tag) {
      case 'mobile:mobile':
        break;
      case TagNames.loc:
        {
          const errMsg = getURLError(text, 'Sitemap URL');
          if (errMsg) {
            this.logger('warn', 'Invalid URL in sitemap:', errMsg);
            this.err(`Invalid URL in sitemap: ${errMsg}`);
          } else {
            this.currentItem.url = text;
          }
        }
        break;
      case TagNames.changefreq:
        if (isValidChangeFreq(text)) {
          this.currentItem.changefreq = text;
        }
        break;
      case TagNames.priority:
        {
          const priority = parseFloat(text);
          if (!isValidPriority(priority)) {
            this.report(
              'warn',
              `Invalid priority "${text}" - must be between ${LIMITS.MIN_PRIORITY} and ${LIMITS.MAX_PRIORITY}`
            );
          } else {
            this.currentItem.priority = priority;
          }
        }
        break;
      case TagNames.lastmod:
        if (isValidISODate(text)) {
          this.currentItem.lastmod = text;
        } else {
          this.report(
            'warn',
            `Invalid lastmod date format "${text}" - expected ISO 8601 format`
          );
        }
        break;
      case TagNames.expires:
        {
          // As the writer gives it, so a second round trip changes nothing.
          // toJSON() returns null for a date such as 2024-13-45.
          const expires = isValidISODate(text) && new Date(text).toJSON();
          if (expires && isValidISODate(expires)) {
            this.currentItem.expires = expires;
          } else {
            this.report(
              'warn',
              `Invalid expires date format "${text}" - expected ISO 8601 format`
            );
          }
        }
        break;
      default: {
        const row = FIELDS_BY_TAG.get(tag);
        if (!row) {
          this.logger('log', 'unhandled text for tag:', tag, `'${text}'`);
          this.err(`unhandled text for tag: ${tag} '${text}'`);
          break;
        }
        const target = this.targetFor(row.part);
        const value = row.read(text, this.warn, target[row.key]);
        if (value !== undefined) {
          target[row.key] = value;
        }
      }
    }
  }

  /** The object that stores the fields of one table in item-fields.ts */
  private targetFor(
    part: 'video' | 'image' | 'news' | 'publication'
  ): StringObj {
    if (part === 'video') return this.currentVideo;
    if (part === 'image') return this.currentImage;
    // Missing if a nested </url> has replaced the item that onOpenTag set it on
    const news = (this.currentItem.news ??= newsTemplate());
    return part === 'news' ? news : news.publication;
  }

  protected onAttribute(currentTag: string, attr: QualifiedAttribute): void {
    const row = FIELDS_BY_TAG.get(currentTag);
    if (
      currentTag === TagNames.urlset ||
      currentTag === TagNames['xhtml:link'] ||
      row?.fixedAttrs
    ) {
      return;
    }
    const known = row?.attrs?.find(({ name }) => name === attr.name);
    let warned = false;
    const warn = (message: string): void => {
      warned = true;
      this.warn(message);
    };
    const value = known?.read(attr.value, warn);
    if (row && known && value !== undefined) {
      this.targetFor(row.part)[known.key] = value;
    } else if (!warned) {
      this.unhandledAttr(currentTag, attr);
    }
  }

  /** Reports an attribute that was not stored, in words that depend on the tag */
  private unhandledAttr(
    tag: string,
    { name, value }: QualifiedAttribute
  ): void {
    switch (tag) {
      case TagNames['video:platform']:
        this.logger('log', 'unhandled attr for video:platform', name, value);
        this.err(`unhandled attr: ${tag} ${name} ${value}`);
        return;
      case TagNames['video:gallery_loc']:
        this.logger('log', 'unhandled attr for video:galler_loc', name);
        break;
      case TagNames['video:price']:
      case TagNames['video:player_loc']:
      case TagNames['video:uploader']:
        this.logger('log', `unhandled attr for ${tag}`, name);
        break;
      default:
        this.logger('log', 'unhandled attr', tag, name);
    }
    this.err(`unhandled attr: ${tag} ${name}`);
  }

  protected onCloseTag(tag: string): void {
    switch (tag) {
      case TagNames.url:
        this.emitEntry(this.currentItem);
        this.currentItem = tagTemplate();
        break;
      case TagNames['video:video']:
        if (this.currentItem.video.length < LIMITS.MAX_VIDEOS_PER_URL) {
          this.currentItem.video.push(this.currentVideo);
        } else {
          this.report(
            'warn',
            `URL has too many videos (max ${LIMITS.MAX_VIDEOS_PER_URL})`
          );
        }
        this.currentVideo = videoTemplate();
        break;
      case TagNames['image:image']:
        if (this.currentItem.img.length < LIMITS.MAX_IMAGES_PER_URL) {
          this.currentItem.img.push(this.currentImage);
        } else {
          this.report(
            'warn',
            `URL has too many images (max ${LIMITS.MAX_IMAGES_PER_URL})`
          );
        }
        this.currentImage = { ...imageTemplate };
        break;
      case TagNames['xhtml:link']:
        if (!this.dontpushCurrentLink) {
          if (this.currentItem.links.length < LIMITS.MAX_LINKS_PER_URL) {
            this.currentItem.links.push(this.currentLink);
          } else {
            this.report(
              'warn',
              `URL has too many links (max ${LIMITS.MAX_LINKS_PER_URL})`
            );
          }
        }
        this.currentLink = { ...linkTemplate };
        this.dontpushCurrentLink = false; // Reset flag for next link
        break;

      default:
        break;
    }
  }
}

/**
  Read xml and resolve with the configuration that would produce it or reject with
  an error
  ```
  import { createReadStream } from 'fs'
  import { Readable } from 'stream'
  import { parseSitemap, SitemapStream, streamToPromise } from 'sitemap'
  const items = await parseSitemap(createReadStream('./example.xml'))
  // produces the same xml
  // you can, of course, more practically modify it or store it
  const sms = new SitemapStream()
  Readable.from(items).pipe(sms)
  console.log((await streamToPromise(sms)).toString())
  ```
  Once the sitemap passes 50,000 `<url>` entries, parsing stops: `xml` is
  destroyed and the promise resolves with the first 50,000 items.
  @param {Readable} xml what to parse
  @return {Promise<SitemapItem[]>} resolves with list of sitemap items that can be fed into a SitemapStream. Rejects with an Error object if `xml` or the parser fails, including on truncated XML.
 */
export async function parseSitemap(xml: Readable): Promise<SitemapItem[]> {
  const parser = new XMLToSitemapItemStream();
  return collectEntries(xml, parser, (max): void => {
    parser.logger(
      'error',
      `Sitemap exceeds maximum of ${max} URLs; ignoring the rest`
    );
  });
}

export type { ObjectStreamToJSONOptions };

const defaultObjectStreamOpts: ObjectStreamToJSONOptions = {
  lineSeparated: false,
};
/**
 * A Transform that converts a stream of objects into a JSON Array or a line
 * separated stringified JSON
 * @param [lineSeparated=false] whether to separate entries by a new line or comma
 */
export class ObjectStreamToJSON<T = SitemapItem> extends Transform {
  lineSeparated: boolean;
  firstWritten: boolean;

  constructor(opts = defaultObjectStreamOpts) {
    super({ ...opts, writableObjectMode: true });
    this.lineSeparated = opts.lineSeparated;
    this.firstWritten = false;
  }

  _transform(chunk: T, encoding: string, cb: TransformCallback): void {
    if (!this.firstWritten) {
      this.firstWritten = true;
      if (!this.lineSeparated) {
        this.push('[');
      }
    } else if (this.lineSeparated) {
      this.push('\n');
    } else {
      this.push(',');
    }
    if (chunk) {
      this.push(JSON.stringify(chunk));
    }
    cb();
  }

  _flush(cb: TransformCallback): void {
    if (!this.lineSeparated) {
      this.push(']');
    }
    cb();
  }
}
