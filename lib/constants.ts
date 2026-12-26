/*!
 * Sitemap
 * Copyright(c) 2011 Eugene Kalinin
 * MIT Licensed
 */

/**
 * Security limits for sitemap generation and parsing
 *
 * These limits are based on:
 * - sitemaps.org protocol specification
 * - Security best practices to prevent DoS and injection attacks
 * - Google's sitemap extension specifications
 *
 * @see https://www.sitemaps.org/protocol.html
 * @see https://developers.google.com/search/docs/advanced/sitemaps/build-sitemap
 */
export const LIMITS = {
  MIN_URL_LENGTH: 12,
  MAX_URL_LENGTH: 2048,
  URL_PROTOCOL_REGEX: /^https?:\/\//i,

  MIN_SITEMAP_ITEM_LIMIT: 1,
  MAX_SITEMAP_ITEM_LIMIT: 50000,
  MAX_SITEMAP_BYTES: 52428800, // 50 MB
  MAX_SITEMAPS_PER_INDEX: 50000,
  MAX_NEWS_PER_SITEMAP: 1000,

  MIN_PRIORITY: 0,
  MAX_PRIORITY: 1,
  PRIORITY_STRING_REGEX: /^\s*(?:\d+\.?\d*|\.\d+)\s*$/,

  MIN_VIDEO_DURATION: 0,
  MAX_VIDEO_DURATION: 28800, // 8 hours
  MIN_VIDEO_RATING: 0,
  MAX_VIDEO_RATING: 5,
  MIN_VIDEO_VIEW_COUNT: 0,

  MAX_VIDEO_TITLE_LENGTH: 100,
  MAX_VIDEO_DESCRIPTION_LENGTH: 2048,
  MAX_VIDEO_CATEGORY_LENGTH: 256,
  MAX_TAGS_PER_VIDEO: 32,

  MAX_NEWS_TITLE_LENGTH: 200,
  MAX_NEWS_NAME_LENGTH: 256,

  MAX_IMAGE_CAPTION_LENGTH: 512,
  MAX_IMAGE_TITLE_LENGTH: 512,

  MAX_IMAGES_PER_URL: 1000,
  MAX_VIDEOS_PER_URL: 100,
  MAX_LINKS_PER_URL: 100,

  /**
   * Total entries in a sitemap.
   * @deprecated Unused; the parsers cap entries at MAX_SITEMAP_ITEM_LIMIT
   * (same value), overridable with their `maxEntries` option.
   */
  MAX_URL_ENTRIES: 50000,

  ISO_DATE_REGEX:
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{3})?([+-]\d{2}:\d{2}|Z)?)?$/,

  MAX_CUSTOM_NAMESPACES: 20,
  MAX_NAMESPACE_LENGTH: 512,

  MAX_PARSER_CHAR_DATA_LENGTH: 65536,

  MAX_PARSER_ERRORS: 100,
} as const;

/**
 * Default maximum number of items in each sitemap XML file, shared by
 * SitemapAndIndexStream, simpleSitemapAndIndex and the CLI.
 * Set below the 50,000 max to leave headroom under the 50MB uncompressed
 * file-size limit, which entries with images, video or news can approach.
 *
 * @see https://www.sitemaps.org/protocol.html#index
 */
export const DEFAULT_SITEMAP_ITEM_LIMIT = 45000;

export const DEFAULT_GENERATION_TIMEOUT = 600;

export const GZIP_INPUT_CHUNK_LENGTH = 64 * 1024;

export const INVALID_XML_CHARS_REGEX =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u0084\u0086-\u009F\uD800-\uDFFF\p{NChar}]/gu;

export const MAX_SITEMAP_YEAR = 9999;

export const W3C_DATE_REGEX =
  /^\d{4}(?:-\d{2}(?:-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[+-]\d{2}:\d{2}|Z)?)?)?)?$/;

export const MAX_CODE_POINT = 0x10ffff;

export const MAX_SHOWN_URL_LENGTH = 100;

/** @see https://www.sitemaps.org/protocol.html */
export const SITEMAP_NAMESPACE_URI =
  'http://www.sitemaps.org/schemas/sitemap/0.9';

const EXTENSION_NAMESPACE_URIS = {
  news: 'http://www.google.com/schemas/sitemap-news/0.9',
  xhtml: 'http://www.w3.org/1999/xhtml',
  image: 'http://www.google.com/schemas/sitemap-image/1.1',
  video: 'http://www.google.com/schemas/sitemap-video/1.1',
} as const;

export const NAMESPACES = {
  news: `xmlns:news="${EXTENSION_NAMESPACE_URIS.news}"`,
  xhtml: `xmlns:xhtml="${EXTENSION_NAMESPACE_URIS.xhtml}"`,
  image: `xmlns:image="${EXTENSION_NAMESPACE_URIS.image}"`,
  video: `xmlns:video="${EXTENSION_NAMESPACE_URIS.video}"`,
} as const;
export const NAMESPACE_PREFIXES = Object.keys(
  NAMESPACES
) as (keyof typeof NAMESPACES)[];

export const PREFIX_BY_NAMESPACE_URI: ReadonlyMap<string, string> = new Map([
  [SITEMAP_NAMESPACE_URI, ''],
  ['http://www.google.com/schemas/sitemap-mobile/1.0', 'mobile:'],
  ...NAMESPACE_PREFIXES.map((prefix): [string, string] => [
    EXTENSION_NAMESPACE_URIS[prefix],
    `${prefix}:`,
  ]),
]);
