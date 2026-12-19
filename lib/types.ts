import type { WriteStream } from 'node:fs';
import type { Readable, ReadableOptions, TransformOptions } from 'node:stream';
import type { URL } from 'node:url';
import type { SitemapStream } from './sitemap-stream.js';

/**
 * How frequently the page is likely to change. This value provides general
 * information to search engines and may not correlate exactly to how often they crawl the page. Please note that the
 * value of this tag is considered a hint and not a command. See
 * <https://www.sitemaps.org/protocol.html#xmlTagDefinitions> for the acceptable
 * values
 */
export enum EnumChangefreq {
  DAILY = 'daily',
  MONTHLY = 'monthly',
  ALWAYS = 'always',
  HOURLY = 'hourly',
  WEEKLY = 'weekly',
  YEARLY = 'yearly',
  NEVER = 'never',
}

export enum EnumYesNo {
  YES = 'YES',
  NO = 'NO',
  Yes = 'Yes',
  No = 'No',
  yes = 'yes',
  no = 'no',
}

export enum EnumAllowDeny {
  ALLOW = 'allow',
  DENY = 'deny',
}

/**
 * https://support.google.com/webmasters/answer/74288?hl=en&ref_topic=4581190
 */
export interface NewsItem {
  access?: 'Registration' | 'Subscription';
  publication: {
    name: string;
    /**
     * The `<language>` is the language of your publication. Use an ISO 639
     * language code (2 or 3 letters).
     */
    language: string;
  };
  /**
   * @example 'PressRelease, Blog'
   */
  genres?: string;
  /**
   * Article publication date in W3C format, using either the "complete date" (YYYY-MM-DD) format or the "complete date
   * plus hours, minutes, and seconds"
   */
  publication_date: string;
  /**
   * The title of the news article
   * @example 'Companies A, B in Merger Talks'
   */
  title: string;
  /**
   * @example 'business, merger, acquisition'
   */
  keywords?: string;
  /**
   * @example 'NASDAQ:A, NASDAQ:B'
   */
  stock_tickers?: string;
}

/**
 * Sitemap Image
 * https://support.google.com/webmasters/answer/178636?hl=en&ref_topic=4581190
 */
export interface Img {
  /**
   * The URL of the image
   * @example 'https://example.com/image.jpg'
   */
  url: string;
  /**
   * The caption of the image
   * @example 'Thanksgiving dinner'
   */
  caption?: string;
  /**
   * The title of the image
   * @example 'Star Wars EP IV'
   */
  title?: string;
  /**
   * The geographic location of the image.
   * @example 'Limerick, Ireland'
   */
  geoLocation?: string;
  /**
   * A URL to the license of the image.
   * @example 'https://example.com/license.txt'
   */
  license?: string;
}

interface VideoItemBase {
  /**
   * A URL pointing to the video thumbnail image file
   * @example "https://rtv3-img-roosterteeth.akamaized.net/store/0e841100-289b-4184-ae30-b6a16736960a.jpg/sm/thumb3.jpg"
   */
  thumbnail_loc: string;
  /**
   * The title of the video
   * @example '2018:E6 - GoldenEye: Source'
   */
  title: string;
  /**
   * A description of the video. Maximum 2048 characters.
   * @example 'We play gun game in GoldenEye: Source with a good friend of ours. His name is Gruchy. Dan Gruchy.'
   */
  description: string;
  /**
   * A URL pointing to the actual video media file. Should be one of the supported formats. HTML is not a supported
   * format. Flash is allowed, but no longer supported on most mobile platforms, and so may be indexed less well. Must
   * not be the same as the `<loc>` URL.
   * @example "http://streamserver.example.com/video123.mp4"
   */
  content_loc?: string;
  /**
   * A URL pointing to a player for a specific video. Usually this is the information in the src element of an `<embed>`
   * tag. Must not be the same as the `<loc>` URL
   * @example "https://roosterteeth.com/embed/rouletsplay-2018-goldeneye-source"
   */
  player_loc?: string;
  /**
   * A string the search engine can append as a query param to enable automatic
   * playback. Equivilant to auto play attr on player_loc tag.
   * @example 'ap=1'
   */
  'player_loc:autoplay'?: string;
  /**
   * The length of the video in seconds, from 0 to 28800
   * @example 600
   */
  duration?: number;
  /**
   * The date after which the video will no longer be available.
   * @example "2012-07-16T19:20:30+08:00"
   */
  expiration_date?: string;
  /**
   * The number of times the video has been viewed
   */
  view_count?: number;
  /**
   * The date the video was first published, in W3C format.
   * @example "2012-07-16T19:20:30+08:00"
   */
  publication_date?: string;
  /**
   * A short description of the broad category that the video belongs to. This is a string no longer than 256 characters.
   * @example Baking
   */
  category?: string;
  /**
   * Whether to show or hide your video in search results from specific countries.
   * @example "IE GB US CA"
   */
  restriction?: string;
  /**
   * Whether the countries in restriction are allowed or denied
   * @example 'deny'
   */
  'restriction:relationship'?: EnumAllowDeny;
  gallery_loc?: string;
  /**
   * [Optional] Specifies the URL of a webpage with additional information about this uploader. This URL must be in the same domain as the <loc> tag.
   * @see https://developers.google.com/search/docs/advanced/sitemaps/video-sitemaps
   * @example http://www.example.com/users/grillymcgrillerson
   */
  'uploader:info'?: string;
  'gallery_loc:title'?: string;
  /**
   * The price to download or view the video. Omit this tag for free videos.
   * @example "1.99"
   */
  price?: string;
  /**
   * Specifies the resolution of the purchased version. Supported values are hd and sd.
   * @example "HD"
   */
  'price:resolution'?: Resolution;
  /**
   * Specifies the currency in ISO4217 format.
   * @example "USD"
   */
  'price:currency'?: string;
  /**
   * Specifies the purchase option. Supported values are rend and own.
   * @example "rent"
   */
  'price:type'?: PriceType;
  /**
   * The video uploader's name. Only one <video:uploader> is allowed per video. String value, max 255 characters.
   * @example "GrillyMcGrillerson"
   */
  uploader?: string;
  /**
   * Whether to show or hide your video in search results on specified platform types. This is a list of space-delimited
   * platform types. See <https://support.google.com/webmasters/answer/80471?hl=en&ref_topic=4581190> for more detail
   * @example "tv"
   */
  platform?: string;
  id?: string;
  'platform:relationship'?: EnumAllowDeny;
}

/**
 * Video price type - supports both lowercase and uppercase variants
 * as allowed by the Google Video Sitemap specification
 * @see https://developers.google.com/search/docs/advanced/sitemaps/video-sitemaps
 */
export type PriceType = 'rent' | 'purchase' | 'RENT' | 'PURCHASE';

/**
 * Video resolution - supports both lowercase and uppercase variants
 * as allowed by the Google Video Sitemap specification
 * @see https://developers.google.com/search/docs/advanced/sitemaps/video-sitemaps
 */
export type Resolution = 'HD' | 'hd' | 'sd' | 'SD';

/**
 * Sitemap video. <https://support.google.com/webmasters/answer/80471?hl=en&ref_topic=4581190>
 */
export interface VideoItem extends VideoItemBase {
  /**
   * An arbitrary string tag describing the video. Tags are generally very short descriptions of key concepts associated
   * with a video or piece of content.
   * @example ['Baking']
   */
  tag: string[];
  /**
   * Whether the search engine can embed the video in search results. Allowed values are yes or no.
   */
  'player_loc:allow_embed'?: EnumYesNo;
  /**
   * The rating of the video. Supported values are float numbers.
   * @example 2.5
   */
  rating?: number;
  family_friendly?: EnumYesNo;
  /**
   * Indicates whether a subscription (either paid or free) is required to view
   * the video. Allowed values are yes or no.
   */
  requires_subscription?: EnumYesNo;
  /**
   * Indicates whether the video is a live stream. Supported values are yes or no.
   */
  live?: EnumYesNo;
}

/**
 * Sitemap video. <https://support.google.com/webmasters/answer/80471?hl=en&ref_topic=4581190>
 */
export interface VideoItemLoose extends VideoItemBase {
  /**
   * An arbitrary string tag describing the video. Tags are generally very short descriptions of key concepts associated
   * with a video or piece of content.
   * @example ['Baking']
   */
  tag?: string | string[];
  /**
   * Whether the search engine can embed the video in search results. Allowed
   * values are yes or no, or a boolean.
   */
  'player_loc:allow_embed'?: EnumYesNo | boolean;
  /**
   * The rating of the video. Supported values are float numbers.
   * @example 2.5
   */
  rating?: string | number;
  family_friendly?: EnumYesNo | boolean;
  requires_subscription?: EnumYesNo | boolean;
  /**
   * Indicates whether the video is a live stream. Supported values are yes or no.
   */
  live?: EnumYesNo | boolean;
}

/**
 * https://support.google.com/webmasters/answer/189077
 */
export interface LinkItem {
  /**
   * @example 'en'
   */
  lang: string;
  /**
   * @example 'en-us'
   */
  hreflang?: string;
  url: string;
}

export interface IndexItem {
  url: string;
  lastmod?: string;
}

interface SitemapItemBase {
  lastmod?: string;
  changefreq?: EnumChangefreq;
  fullPrecisionPriority?: boolean;
  news?: NewsItem;
  /**
   * When the page expires, as any string that `new Date()` accepts. Parsed
   * items have it in the form that the writer uses.
   * @example '2019-01-01T00:00:00.000Z'
   */
  expires?: string;
  androidLink?: string;
  ampLink?: string;
  url: string;
}

/**
 * Strict options for individual sitemap entries
 */
export interface SitemapItem extends SitemapItemBase {
  priority?: number;
  img: Img[];
  video: VideoItem[];
  links: LinkItem[];
}

/**
 * Options for individual sitemap entries prior to normalization
 */
export interface SitemapItemLoose extends SitemapItemBase {
  /**
   * A number between 0 and 1. A numeric string such as `'0.5'` is converted
   * to a number.
   */
  priority?: number | string;
  video?: VideoItemLoose | VideoItemLoose[];
  img?: string | Img | (string | Img)[];
  links?: LinkItem[];
  lastmodfile?: string | Buffer | URL;
  lastmodISO?: string;
  lastmodrealtime?: boolean;
}

/**
 * How to handle errors in passed in urls
 */
export enum ErrorLevel {
  /**
   * Validation will be skipped and nothing logged or thrown.
   */
  SILENT = 'silent',
  /**
   * If an invalid value is encountered, the stream's `logger` is called with
   * details (console.warn by default)
   */
  WARN = 'warn',
  /**
   * An Error will be thrown on encountering invalid data.
   */
  THROW = 'throw',
}

export type ErrorHandler = (error: Error, level: ErrorLevel) => void;

/**
 * Receives every message the library would otherwise print to the console.
 * Pass one as the `logger` option of any stream, or pass `false` to silence it.
 */
export type Logger = (
  level: 'warn' | 'error' | 'info' | 'log',
  ...message: Parameters<Console['log']>
) => void;

export enum TagNames {
  url = 'url',
  loc = 'loc',
  urlset = 'urlset',
  lastmod = 'lastmod',
  changefreq = 'changefreq',
  priority = 'priority',
  'video:thumbnail_loc' = 'video:thumbnail_loc',
  'video:video' = 'video:video',
  'video:title' = 'video:title',
  'video:description' = 'video:description',
  'video:tag' = 'video:tag',
  'video:duration' = 'video:duration',
  'video:player_loc' = 'video:player_loc',
  'video:content_loc' = 'video:content_loc',
  'image:image' = 'image:image',
  'image:loc' = 'image:loc',
  'image:geo_location' = 'image:geo_location',
  'image:license' = 'image:license',
  'image:title' = 'image:title',
  'image:caption' = 'image:caption',
  'video:requires_subscription' = 'video:requires_subscription',
  'video:publication_date' = 'video:publication_date',
  'video:id' = 'video:id',
  'video:restriction' = 'video:restriction',
  'video:family_friendly' = 'video:family_friendly',
  'video:view_count' = 'video:view_count',
  'video:uploader' = 'video:uploader',
  'video:expiration_date' = 'video:expiration_date',
  'video:platform' = 'video:platform',
  'video:price' = 'video:price',
  'video:rating' = 'video:rating',
  'video:category' = 'video:category',
  'video:live' = 'video:live',
  'video:gallery_loc' = 'video:gallery_loc',
  'news:news' = 'news:news',
  'news:publication' = 'news:publication',
  'news:name' = 'news:name',
  'news:access' = 'news:access',
  'news:genres' = 'news:genres',
  'news:publication_date' = 'news:publication_date',
  'news:title' = 'news:title',
  'news:keywords' = 'news:keywords',
  'news:stock_tickers' = 'news:stock_tickers',
  'news:language' = 'news:language',
  'mobile:mobile' = 'mobile:mobile',
  'xhtml:link' = 'xhtml:link',
  expires = 'expires',
}

export enum IndexTagNames {
  sitemap = 'sitemap',
  sitemapindex = 'sitemapindex',
  loc = 'loc',
  lastmod = 'lastmod',
}

/**
 * Generic object with string keys and any values
 * Used for XML attribute building and other flexible data structures
 */
export interface StringObj {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [index: string]: any;
}

/**
 * Receives the joined character data for an element, or a message when the
 * element's character data was dropped for exceeding the buffer cap.
 * Internal: index.ts does not re-export it.
 */
export interface CharDataHandlers {
  onText: (tag: string, text: string) => void;
  onOverflow: (message: string) => void;
}

/**
 * Buffers a SAX parser's character data (text and CDATA) per element and
 * hands it to CharDataHandlers at each tag boundary.
 * Internal: index.ts does not re-export it.
 */
export interface CharDataBuffer {
  openTag: (name: string) => void;
  append: (text: string) => void;
  closeTag: () => void;
}

/**
 * Options shared by the XML parser streams (`XMLToSitemapItemStream` and
 * `XMLToSitemapIndexStream`).
 */
export interface SaxParserStreamOptions extends TransformOptions {
  level?: ErrorLevel;
  logger?: Logger | false;
  /**
   * Maximum number of entries (`<url>` or `<sitemap>` elements) to emit.
   * Entries past the cap are dropped and reported once as an error, so
   * untrusted input can't grow memory without bound. A non-negative integer,
   * or `Infinity` for no cap.
   * @default 50000 (per sitemaps.org)
   */
  maxEntries?: number;
}

/** Options for `XMLToSitemapItemStream` */
// Kept as a named interface for backward compatibility and declaration merging
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface XMLToSitemapItemStreamOptions extends SaxParserStreamOptions {}

/** Options for `XMLToSitemapIndexStream` */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface XMLToSitemapIndexItemStreamOptions extends SaxParserStreamOptions {}

/**
 * What a parser subclass tells the shared `SaxParserStream` base. Internal:
 * index.ts does not re-export it.
 */
export interface SaxParserStreamConfig {
  /** Whether a tag belongs to the parsed format; others are reported */
  isKnownTag: (name: string) => boolean;
  /** Error text for the first entry past the entry cap */
  overflowMessage: (maxEntries: number) => string;
}

/**
 * Options for `openSitemapFile`, which writes one sitemap of a
 * `SitemapAndIndexStream` to `sitemap-N.xml` (or `sitemap-N.xml.gz`).
 * Internal: shared by `simpleSitemapAndIndex` and the CLI; index.ts does not
 * re-export it.
 */
export interface SitemapFileOptions {
  /** Directory the sitemap file is written to */
  destinationDir: string;
  /** Gzip the file and name it `.xml.gz` */
  gzip: boolean;
  /** Builds the sitemap's public URL from its file name, such as `sitemap-0.xml.gz` */
  toURL: (fileName: string) => string;
  /** Names where the URL came from in a validation error */
  urlParamName: string;
  /**
   * Called with any error from the sitemap-to-file pipeline. Usually destroys
   * the `SitemapAndIndexStream`, which also covers failures after it has
   * stopped watching this file.
   */
  onError: (err: Error) => void;
}

/**
 * Which XML namespaces a `SitemapStream` declares on `<urlset>`. An item that
 * uses a namespace that is off declares it on its own `<url>`.
 */
export interface NSArgs {
  news: boolean;
  video: boolean;
  xhtml: boolean;
  image: boolean;
  custom?: string[];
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

export interface SitemapItemStreamOptions extends TransformOptions {
  level?: ErrorLevel;
}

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

/**
 * Callback function type for creating new sitemap streams when the item limit is reached.
 *
 * This function is called by SitemapAndIndexStream to create a new sitemap file when
 * the current one reaches the item limit.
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
 *
 * Internal: index.ts does not re-export it.
 */
export type getSitemapStreamFunc = (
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
   * When the limit is reached the current sitemap file will be closed,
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

export interface ObjectStreamToJSONOptions extends TransformOptions {
  lineSeparated: boolean;
}

export type IndexObjectStreamToJSONOptions = ObjectStreamToJSONOptions;

/**
 * Options for the simpleSitemapAndIndex function
 */
export interface SimpleSitemapAndIndexOptions {
  /**
   * The hostname for all URLs
   * Must be a valid http:// or https:// URL
   */
  hostname: string;
  /**
   * The hostname for the sitemaps if different than hostname
   * Must be a valid http:// or https:// URL
   */
  sitemapHostname?: string;
  /**
   * The urls you want to make a sitemap out of.
   * Can be an array of items, a file path string, a Readable stream, or an array of strings
   */
  sourceData: SitemapItemLoose[] | string | Readable | string[];
  /**
   * Where to write the sitemaps and index
   * Must be a relative path without path traversal sequences
   */
  destinationDir: string;
  /**
   * Where the sitemaps are relative to the hostname. Defaults to root.
   * Must not contain path traversal sequences
   */
  publicBasePath?: string;
  /**
   * How many URLs to write before switching to a new file
   * Must be between 1 and 50,000 per sitemaps.org spec
   * @default 45000
   */
  limit?: number;
  /**
   * Whether to compress the written files
   * @default true
   */
  gzip?: boolean;
  /**
   * Optional URL to an XSL stylesheet
   * Must be a valid http:// or https:// URL
   */
  xslUrl?: string;
  /**
   * Receives validation warnings from the sitemap and index streams.
   * Defaults to the console; pass `false` to silence.
   */
  logger?: Logger | false;
}

export interface ReadlineStreamOptions extends ReadableOptions {
  input: Readable;
}
