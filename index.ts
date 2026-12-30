/*!
 * Sitemap
 * Copyright(c) 2011 Eugene Kalinin
 * MIT Licensed
 */
export {
  /** @deprecated No replacement. It writes the XML of one entry, which `sitemap/xml` does itself. */
  SitemapItemStream,
  /** @deprecated No replacement. It writes the XML of one entry, which `sitemap/xml` does itself. */
  type SitemapItemStreamOptions,
} from './lib/sitemap-item-stream.js';
export {
  /** @deprecated No replacement. It lists the XML tags, which the readers and writers handle themselves. */
  IndexTagNames,
  /** @deprecated Use `formatIndex` from `sitemap/xml`. Pass it to `pipeline()`, or loop over it. */
  SitemapIndexStream,
  /** @deprecated Use `formatIndex` from `sitemap/xml`. Pass it to `pipeline()`, or loop over it. */
  type SitemapIndexStreamOptions,
  /** @deprecated Use `writeSitemap` from `sitemap/files`. Its option `write` replaces `getSitemapStream`. */
  SitemapAndIndexStream,
  /** @deprecated Use `writeSitemap` from `sitemap/files`. Its option `write` replaces `getSitemapStream`. */
  type SitemapAndIndexStreamOptions,
} from './lib/sitemap-index-stream.js';
export {
  /** @deprecated Use `renderSitemap` from `sitemap/xml`. For an index, use `formatIndex`. */
  streamToPromise,
  /** @deprecated Use `formatSitemap` from `sitemap/xml`. Pass it to `pipeline()`, or loop over it. */
  SitemapStream,
  /** @deprecated Use `formatSitemap` from `sitemap/xml`. Pass it to `pipeline()`, or loop over it. */
  type SitemapStreamOptions,
} from './lib/sitemap-stream.js';
export {
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  NoURLError,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  NoConfigError,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  ChangeFreqInvalidError,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  PriorityInvalidError,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoFormat,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  MissingVideoLocation,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoDuration,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoDescription,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoRating,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidAttrValue,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidAttr,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidNewsFormat,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidNewsAccessValue,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  XMLLintUnavailable,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoTitle,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoViewCount,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoTagCount,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoCategory,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoFamilyFriendly,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoYesNo,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidFieldSize,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidLinkHreflang,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoRestriction,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoRestrictionRelationship,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoPlatformRelationship,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidDate,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoPriceType,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoResolution,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidVideoPriceCurrency,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  EmptyStream,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  EmptySitemap,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidPathError,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidHostnameError,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidURLError,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidLimitError,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidPublicBasePathError,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidXSLUrlError,
  /** @deprecated Use `Issue` from `sitemap/xml`. Bad data is reported to `onIssue`, and a bad option throws a `TypeError` or a `RangeError`. */
  InvalidXMLAttributeNameError,
} from './lib/errors.js';
export {
  /** @deprecated Use `SitemapUrl` from `sitemap/xml`. Write plain values, such as `'daily'`, `true` and `{ allow: ['DE'] }`. */
  EnumChangefreq,
  /** @deprecated Use `SitemapUrl` from `sitemap/xml`. Write plain values, such as `'daily'`, `true` and `{ allow: ['DE'] }`. */
  EnumYesNo,
  /** @deprecated Use `SitemapUrl` from `sitemap/xml`. Write plain values, such as `'daily'`, `true` and `{ allow: ['DE'] }`. */
  EnumAllowDeny,
  /** @deprecated Use `Issue` from `sitemap/xml`. Pass `onIssue` to log problems, and `skipInvalid` to go on after a bad URL. */
  ErrorLevel,
  /** @deprecated No replacement. It lists the XML tags, which the readers and writers handle themselves. */
  TagNames,
  /** @deprecated Use `News` from `sitemap/xml`. */
  type NewsItem,
  /** @deprecated Use `Img` from `sitemap/xml`. */
  type Img,
  /** @deprecated Use `Video` from `sitemap/xml`. */
  type PriceType,
  /** @deprecated Use `Video` from `sitemap/xml`. */
  type Resolution,
  /** @deprecated Use `Video` from `sitemap/xml`. */
  type VideoItem,
  /** @deprecated Use `Video` from `sitemap/xml`. */
  type VideoItemLoose,
  /** @deprecated Use `Link` from `sitemap/xml`. */
  type LinkItem,
  /** @deprecated Use `SitemapRef` from `sitemap/xml`. */
  type IndexItem,
  /** @deprecated Use `ParsedUrl` from `sitemap/xml`. */
  type SitemapItem,
  /** @deprecated Use `SitemapUrl` from `sitemap/xml`. */
  type SitemapItemLoose,
  /** @deprecated Use `Issue` from `sitemap/xml`. Pass `onIssue` to log problems, and `skipInvalid` to go on after a bad URL. */
  type ErrorHandler,
  /** @deprecated Use `Issue` from `sitemap/xml`. Pass `onIssue` to log problems, and `skipInvalid` to go on after a bad URL. */
  type Logger,
  /** @deprecated No replacement. It lists the XML tags, which the readers and writers handle themselves. */
  type StringObj,
  /** @deprecated Use `readSitemap` from `sitemap/xml`. For an array, use `Array.fromAsync()`. */
  type SaxParserStreamOptions,
  /** @deprecated Use `SitemapEntry` from `sitemap/xml`. */
  type SitemapEntry,
  /** @deprecated Use `Entries` from `sitemap/xml`. */
  type SitemapEntries,
  /** @deprecated Use `Entries` from `sitemap/xml`. */
  type RereadableEntries,
  /** @deprecated Use `SharedOptions` from `sitemap/xml`. */
  type SitemapOptions,
  /** @deprecated Use `SplitOptions` from `sitemap/files`. */
  type SplitSitemapOptions,
  /** @deprecated Use `renderSitemap` from `sitemap/xml`. The type of its options is `Parameters<typeof renderSitemap>[0]`. */
  type RenderSitemapOptions,
  /** @deprecated Use `writeSitemap` from `sitemap/files`. The type of its options is `Parameters<typeof writeSitemap>[0]`. */
  type WriteSitemapOptions,
  /** @deprecated Use `WrittenSitemap` from `sitemap/files`. */
  type WrittenSitemap,
  /** @deprecated Use `serveSitemap` from `sitemap/files`. With several servers, or none of your own, use `defineSitemap` from `sitemap/site`. */
  type ServeSitemapOptions,
  /** @deprecated Use `NodeHandler` from `sitemap/site`. */
  type SitemapHandler,
} from './lib/types.js';
export {
  /** @deprecated Use `renderSitemap` from `sitemap/xml`. */
  renderSitemap,
  /** @deprecated Use `writeSitemap` from `sitemap/files`. */
  writeSitemap,
} from './lib/sitemap-write.js';
export {
  /** @deprecated Use `serveSitemap` from `sitemap/files`. With several servers, or none of your own, use `defineSitemap` from `sitemap/site`. */
  serveSitemap,
} from './lib/sitemap-serve.js';
export {
  /** @deprecated Use `readLines` from `sitemap/xml`. */
  lineSeparatedURLsToSitemapOptions,
  /** @deprecated No replacement. Write an async generator with a `yield*` for each source. */
  mergeStreams,
  /** @deprecated No replacement. The new functions normalize each entry themselves. */
  normalizeURL,
  /** @deprecated Use `readLines` from `sitemap/xml`. */
  ReadlineStream,
  /** @deprecated Use `readLines` from `sitemap/xml`. */
  type ReadlineStreamOptions,
} from './lib/utils.js';
export {
  /** @deprecated No replacement. Run `sitemap check`, or `xmllint` with this package's `schema` folder. */
  xmlLint,
} from './lib/xmllint.js';
export {
  /** @deprecated Use `readSitemap` from `sitemap/xml`. For an array, use `Array.fromAsync()`. */
  parseSitemap,
  /** @deprecated Use `readSitemap` from `sitemap/xml`. For an array, use `Array.fromAsync()`. */
  XMLToSitemapItemStream,
  /** @deprecated Use `readSitemap` from `sitemap/xml`. For an array, use `Array.fromAsync()`. */
  type XMLToSitemapItemStreamOptions,
  /** @deprecated No replacement. Call `JSON.stringify()` in a loop. */
  ObjectStreamToJSON,
  /** @deprecated No replacement. Call `JSON.stringify()` in a loop. */
  type ObjectStreamToJSONOptions,
} from './lib/sitemap-parser.js';
export {
  /** @deprecated Use `readIndex` from `sitemap/xml`. For the pages of every sitemap in the index, use `readSet`. */
  parseSitemapIndex,
  /** @deprecated Use `readIndex` from `sitemap/xml`. For the pages of every sitemap in the index, use `readSet`. */
  XMLToSitemapIndexStream,
  /** @deprecated Use `readIndex` from `sitemap/xml`. For the pages of every sitemap in the index, use `readSet`. */
  type XMLToSitemapIndexItemStreamOptions,
  /** @deprecated No replacement. Call `JSON.stringify()` in a loop. */
  IndexObjectStreamToJSON,
  /** @deprecated No replacement. Call `JSON.stringify()` in a loop. */
  type IndexObjectStreamToJSONOptions,
} from './lib/sitemap-index-parser.js';

export {
  /** @deprecated Use `writeSitemap` from `sitemap/files`. It names the index `sitemap.xml`, and compresses only with `gzip: true`. */
  simpleSitemapAndIndex,
  /** @deprecated Use `writeSitemap` from `sitemap/files`. It names the index `sitemap.xml`, and compresses only with `gzip: true`. */
  type SimpleSitemapAndIndexOptions,
} from './lib/sitemap-simple.js';

export {
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  validateSMIOptions,
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  validateURL,
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  validatePath,
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  validateLimit,
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  validatePublicBasePath,
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  validateXSLUrl,
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  validators,
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  isPriceType,
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  isResolution,
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  isValidChangeFreq,
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  isValidYesNo,
  /** @deprecated Use `Issue` from `sitemap/xml`. Every function checks its input and reports each problem to `onIssue`. */
  isAllowDeny,
} from './lib/validation.js';

export {
  /** @deprecated No replacement. The new functions split a long list, or fail with a `RangeError` that names the limit. */
  LIMITS,
  /** @deprecated No replacement. The new functions split a long list, or fail with a `RangeError` that names the limit. */
  DEFAULT_SITEMAP_ITEM_LIMIT,
} from './lib/constants.js';
