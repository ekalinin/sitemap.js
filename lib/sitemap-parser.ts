import type { QualifiedAttribute, QualifiedTag } from 'sax';
import {
  Readable,
  Transform,
  type TransformOptions,
  type TransformCallback,
} from 'node:stream';
import { TagNames } from './types.js';
import type {
  SitemapItem,
  VideoItem,
  Img,
  LinkItem,
  NewsItem,
  StringObj,
  TextCounts,
  XMLToSitemapItemStreamOptions,
} from './types.js';
import {
  isValidChangeFreq,
  isValidPriority,
  isValidISODate,
  getURLError,
} from './validation.js';
import { LIMITS } from './constants.js';
import { formatSitemapDate } from './utils.js';
import {
  IMAGE_FIELDS,
  NEWS_FIELDS,
  PUBLICATION_FIELDS,
  VIDEO_FIELDS,
} from './item-fields.js';
import {
  SaxParserStream,
  collectEntries,
  resolveTagName,
} from './sax-parser-stream.js';

// Keyed by symbols, so that a subclass can have a field with the same name.
// `#private` members would do that too, but they fail behind a Proxy.
const kTextCounts = Symbol('textCounts');
const kInUrl = Symbol('inUrl');
const kHasNews = Symbol('hasNews');
const kIgnoringNews = Symbol('ignoringNews');
const kSeenVideoTags = Symbol('seenVideoTags');
const kEarlierVideo = Symbol('earlierVideo');
const kWarn = Symbol('warn');
const kWarnDropped = Symbol('warnDropped');
const kTargetFor = Symbol('targetFor');
const kUnhandledAttr = Symbol('unhandledAttr');

const FIELDS_BY_TAG = new Map(
  [...VIDEO_FIELDS, ...IMAGE_FIELDS, ...PUBLICATION_FIELDS, ...NEWS_FIELDS].map(
    (row) => [row.tag as string, row]
  )
);

function isValidTagName(tagName: string): tagName is TagNames {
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
  private [kTextCounts]: TextCounts = new Map();
  private currentVideo: VideoItem = videoTemplate();
  private currentImage: Img = { ...imageTemplate };
  private currentLink: LinkItem = { ...linkTemplate };
  private dontpushCurrentLink = false;
  private [kInUrl] = false;
  private [kHasNews] = false;
  private [kIgnoringNews] = false;
  /** Tags already seen in the current video, of those it can hold one of */
  private [kSeenVideoTags] = new Set<string>();
  /** The current video before a repeated video:price, which may be empty */
  private [kEarlierVideo]?: VideoItem;
  private [kWarn] = (message: string): void => this.report('warn', message);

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

  protected beforeAttributes(tag: string): void {
    if (tag === TagNames['video:price'] && this[kSeenVideoTags].has(tag)) {
      this[kEarlierVideo] = { ...this.currentVideo };
      delete this.currentVideo.price;
      delete this.currentVideo['price:currency'];
      delete this.currentVideo['price:type'];
      delete this.currentVideo['price:resolution'];
    }
  }

  protected onOpenTag(
    tag: QualifiedTag,
    resolvedName = resolveTagName(tag)
  ): void {
    if (resolvedName === TagNames.url) {
      this[kInUrl] = true;
    } else if (resolvedName === TagNames['news:news']) {
      if (!this[kInUrl]) {
        this[kIgnoringNews] = true;
        this[kWarnDropped]('news:news outside <url> is ignored');
      } else if (this[kHasNews]) {
        this[kIgnoringNews] = true;
        this[kWarnDropped]('a second news:news in a <url> is ignored');
      } else {
        this[kHasNews] = true;
      }
    } else if (
      resolvedName === TagNames['video:price'] ||
      resolvedName === TagNames['video:id']
    ) {
      if (this[kSeenVideoTags].has(resolvedName)) {
        this[kWarnDropped](
          `a video has more than one ${resolvedName}; only the last one that isn't empty is kept`
        );
      }
      this[kSeenVideoTags].add(resolvedName);
    }
    if (
      resolvedName.startsWith('news:') &&
      !this[kIgnoringNews] &&
      !this.currentItem.news
    ) {
      this.currentItem.news = newsTemplate();
    }
    if (resolvedName === 'xhtml:link') {
      if (!this[kInUrl]) {
        this[kWarnDropped]('xhtml:link outside <url> is ignored');
        this.dontpushCurrentLink = true;
        return;
      }
      const rel = getAttrValue(tag.attributes.rel);
      const href = getAttrValue(tag.attributes.href);
      const hreflang = getAttrValue(tag.attributes.hreflang);
      const media = getAttrValue(tag.attributes.media);

      if (!rel || !href) {
        this.report(
          'warn',
          'xhtml:link missing required rel or href attribute'
        );
        this.dontpushCurrentLink = true;
        return;
      }

      if (rel === 'alternate' && (hreflang || media)) {
        this.currentLink = {
          ...(hreflang && { lang: hreflang }),
          url: href,
          ...(media && { media }),
        };
      } else if (rel === 'alternate') {
        this.dontpushCurrentLink = true;
        if (this.currentItem.androidLink !== undefined) {
          this[kWarnDropped](
            'a <url> has more than one alternate xhtml:link without hreflang or media; only the last one is kept'
          );
        }
        this.currentItem.androidLink = href;
      } else if (rel === 'amphtml') {
        this.dontpushCurrentLink = true;
        this.currentItem.ampLink = href;
      } else {
        this.dontpushCurrentLink = true;
        this.logger('log', 'unhandled attr for xhtml:link', tag.attributes);
        this.err(
          `unhandled attr for xhtml:link ${JSON.stringify(tag.attributes)}`
        );
        return;
      }

      // An alternate link keeps its media
      for (const name of rel === 'alternate' ? ['type'] : ['media', 'type']) {
        if (getAttrValue(tag.attributes[name]) !== undefined) {
          this[kWarnDropped](`the ${name} attribute of xhtml:link is dropped`);
        }
      }
    }
  }

  /** Logs content that is valid but has no place in a SitemapItem. Not an error. */
  private [kWarnDropped](message: string): void {
    this.logger('warn', message);
  }

  protected onCharData(tag: string, text: string): void {
    if (this[kIgnoringNews]) return;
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
        if (isValidISODate(text) && !Number.isNaN(Date.parse(text))) {
          this.currentItem.expires = formatSitemapDate(text);
        } else {
          this.report(
            'warn',
            `Invalid expires date format "${text}" - expected ISO 8601 format`
          );
        }
        break;
      default: {
        const row = FIELDS_BY_TAG.get(tag);
        if (!row) {
          this.logger('log', 'unhandled text for tag:', tag, `'${text}'`);
          this.err(`unhandled text for tag: ${tag} '${text}'`);
          break;
        }
        const target = this[kTargetFor](row.part);
        const value = row.read(
          text,
          this[kWarn],
          target[row.key],
          this[kTextCounts]
        );
        if (value !== undefined) {
          target[row.key] = value;
        }
      }
    }
  }

  private [kTargetFor](
    part: 'video' | 'image' | 'news' | 'publication'
  ): StringObj {
    if (part === 'video') return this.currentVideo;
    if (part === 'image') return this.currentImage;
    const news = (this.currentItem.news ??= newsTemplate());
    return part === 'news' ? news : news.publication;
  }

  protected onAttribute(currentTag: string, attr: QualifiedAttribute): void {
    if (this[kIgnoringNews]) return;
    const row = FIELDS_BY_TAG.get(currentTag);
    if (
      currentTag === TagNames['video:id'] &&
      attr.name === 'type' &&
      attr.value !== row?.writeOnlyAttrs?.type
    ) {
      this[kWarnDropped](`the type "${attr.value}" of video:id is dropped`);
    }
    if (
      currentTag === TagNames.urlset ||
      currentTag === TagNames['xhtml:link'] ||
      row?.writeOnlyAttrs
    ) {
      return;
    }
    const known = row?.attrs?.find(({ name }) => name === attr.name);
    let warned = false;
    const warn = (message: string): void => {
      warned = true;
      this[kWarn](message);
    };
    const value = known?.read(attr.value, warn);
    if (row && known && value !== undefined) {
      const target = this[kTargetFor](row.part);
      target[known.key] = value;
      if (row.write === 'ifTruthyOrHasAttr') {
        target[row.key] ??= '';
      }
    } else if (!warned) {
      this[kUnhandledAttr](currentTag, attr);
    }
  }

  private [kUnhandledAttr](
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
        this[kInUrl] = false;
        this[kHasNews] = false;
        break;
      case TagNames['news:news']:
        this[kIgnoringNews] = false;
        break;
      case TagNames['video:price']:
        if (this[kEarlierVideo]?.price && !this.currentVideo.price) {
          this.currentVideo = this[kEarlierVideo];
        }
        this[kEarlierVideo] = undefined;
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
        this[kSeenVideoTags].clear();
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
        this.dontpushCurrentLink = false;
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

export interface ObjectStreamToJSONOptions extends TransformOptions {
  lineSeparated: boolean;
}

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
      // Node's readline treats both characters as line breaks, even in JSON strings.
      this.push(
        JSON.stringify(chunk)
          .replaceAll('\u2028', '\\u2028')
          .replaceAll('\u2029', '\\u2029')
      );
    }
    cb();
  }

  _flush(cb: TransformCallback): void {
    if (!this.lineSeparated) {
      this.push(this.firstWritten ? ']' : '[]');
    }
    cb();
  }
}
