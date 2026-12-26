/*!
 * Sitemap
 * Copyright(c) 2011 Eugene Kalinin
 * MIT Licensed
 */
export {
  SitemapItemStream,
  type SitemapItemStreamOptions,
} from './lib/sitemap-item-stream.js';
export {
  IndexTagNames,
  SitemapIndexStream,
  type SitemapIndexStreamOptions,
  SitemapAndIndexStream,
  type SitemapAndIndexStreamOptions,
} from './lib/sitemap-index-stream.js';
export {
  streamToPromise,
  SitemapStream,
  type SitemapStreamOptions,
} from './lib/sitemap-stream.js';
export {
  NoURLError,
  NoConfigError,
  ChangeFreqInvalidError,
  PriorityInvalidError,
  InvalidVideoFormat,
  MissingVideoLocation,
  InvalidVideoDuration,
  InvalidVideoDescription,
  InvalidVideoRating,
  InvalidAttrValue,
  InvalidAttr,
  InvalidNewsFormat,
  InvalidNewsAccessValue,
  XMLLintUnavailable,
  InvalidVideoTitle,
  InvalidVideoViewCount,
  InvalidVideoTagCount,
  InvalidVideoCategory,
  InvalidVideoFamilyFriendly,
  InvalidVideoYesNo,
  InvalidFieldSize,
  InvalidLinkHreflang,
  InvalidVideoRestriction,
  InvalidVideoRestrictionRelationship,
  InvalidVideoPlatformRelationship,
  InvalidDate,
  InvalidVideoPriceType,
  InvalidVideoResolution,
  InvalidVideoPriceCurrency,
  EmptyStream,
  EmptySitemap,
  InvalidPathError,
  InvalidHostnameError,
  InvalidURLError,
  InvalidLimitError,
  InvalidPublicBasePathError,
  InvalidXSLUrlError,
  InvalidXMLAttributeNameError,
} from './lib/errors.js';
export {
  EnumChangefreq,
  EnumYesNo,
  EnumAllowDeny,
  ErrorLevel,
  TagNames,
  type NewsItem,
  type Img,
  type PriceType,
  type Resolution,
  type VideoItem,
  type VideoItemLoose,
  type LinkItem,
  type IndexItem,
  type SitemapItem,
  type SitemapItemLoose,
  type ErrorHandler,
  type Logger,
  type StringObj,
  type SaxParserStreamOptions,
  type SitemapEntry,
  type SitemapEntries,
  type RereadableEntries,
  type SitemapOptions,
  type SplitSitemapOptions,
  type RenderSitemapOptions,
  type WriteSitemapOptions,
  type WrittenSitemap,
  type ServeSitemapOptions,
  type SitemapHandler,
} from './lib/types.js';
export { renderSitemap, writeSitemap } from './lib/sitemap-write.js';
export { serveSitemap } from './lib/sitemap-serve.js';
export {
  lineSeparatedURLsToSitemapOptions,
  mergeStreams,
  normalizeURL,
  ReadlineStream,
  type ReadlineStreamOptions,
} from './lib/utils.js';
export { xmlLint } from './lib/xmllint.js';
export {
  parseSitemap,
  XMLToSitemapItemStream,
  type XMLToSitemapItemStreamOptions,
  ObjectStreamToJSON,
  type ObjectStreamToJSONOptions,
} from './lib/sitemap-parser.js';
export {
  parseSitemapIndex,
  XMLToSitemapIndexStream,
  type XMLToSitemapIndexItemStreamOptions,
  IndexObjectStreamToJSON,
  type IndexObjectStreamToJSONOptions,
} from './lib/sitemap-index-parser.js';

export {
  simpleSitemapAndIndex,
  type SimpleSitemapAndIndexOptions,
} from './lib/sitemap-simple.js';

export {
  validateSMIOptions,
  validateURL,
  validatePath,
  validateLimit,
  validatePublicBasePath,
  validateXSLUrl,
  validators,
  isPriceType,
  isResolution,
  isValidChangeFreq,
  isValidYesNo,
  isAllowDeny,
} from './lib/validation.js';

export { LIMITS, DEFAULT_SITEMAP_ITEM_LIMIT } from './lib/constants.js';
