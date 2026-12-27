/*!
 * Sitemap
 * Copyright(c) 2011 Eugene Kalinin
 * MIT Licensed
 */

import {
  InvalidPathError,
  InvalidURLError,
  InvalidLimitError,
  InvalidPublicBasePathError,
  InvalidXSLUrlError,
  InvalidXMLAttributeNameError,
  ChangeFreqInvalidError,
  InvalidAttrValue,
  InvalidFieldSize,
  InvalidNewsAccessValue,
  InvalidNewsFormat,
  InvalidVideoDescription,
  InvalidVideoDuration,
  InvalidVideoFormat,
  MissingVideoLocation,
  InvalidVideoRating,
  NoURLError,
  NoConfigError,
  PriorityInvalidError,
  InvalidVideoTitle,
  InvalidVideoViewCount,
  InvalidVideoTagCount,
  InvalidVideoCategory,
  InvalidVideoFamilyFriendly,
  InvalidVideoYesNo,
  InvalidLinkHreflang,
  InvalidVideoRestriction,
  InvalidVideoRestrictionRelationship,
  InvalidVideoPlatformRelationship,
  InvalidDate,
  InvalidVideoPriceType,
  InvalidVideoResolution,
  InvalidVideoPriceCurrency,
} from './errors.js';
import {
  ErrorLevel,
  EnumChangefreq,
  EnumYesNo,
  EnumAllowDeny,
  TagNames,
} from './types.js';
import type {
  SitemapItem,
  PriceType,
  Resolution,
  NewsItem,
  VideoItem,
  ErrorHandler,
  LinkItem,
  NSArgs,
  SitemapEntries,
  SitemapEntry,
} from './types.js';
import {
  INVALID_XML_CHARS_REGEX,
  LIMITS,
  MAX_CODE_POINT,
  NAMESPACE_PREFIXES,
  W3C_DATE_REGEX,
} from './constants.js';
import { defaultLogger, loggingErrorHandler } from './logger.js';
import { isAbsolute } from 'node:path';

const allowDeny = /^(?:allow|deny)$/;
const xsdWord = String.raw`[^\p{P}\p{Z}\p{C}]+`;
const ticker = `${xsdWord}:${xsdWord}`;
export const validators: { [index: string]: RegExp } = {
  'price:currency': /^[A-Z]{3}$/,
  'price:type': /^(?:rent|purchase|RENT|PURCHASE)$/,
  'price:resolution': /^(?:HD|hd|sd|SD)$/,
  'platform:relationship': allowDeny,
  'restriction:relationship': allowDeny,
  restriction: /^([A-Z]{2}( +[A-Z]{2})*)?$/,
  platform: /^((web|mobile|tv)( (web|mobile|tv))*)?$/,
  language: /^(zh-cn|zh-tw|[a-z]{2,3})$/,
  genres:
    /^(PressRelease|Satire|Blog|OpEd|Opinion|UserGenerated)(, *(PressRelease|Satire|Blog|OpEd|Opinion|UserGenerated))*$/,
  stock_tickers: new RegExp(`^(${ticker}(, *${ticker}){0,4})?$`, 'u'),
};

/**
 * Type guard to check if a string is a valid price type
 */
export function isPriceType(pt: string | PriceType): pt is PriceType {
  return validators['price:type'].test(pt);
}

/**
 * Type guard to check if a string is a valid resolution
 */
export function isResolution(res: string): res is Resolution {
  return validators['price:resolution'].test(res);
}

const CHANGEFREQ = Object.values(EnumChangefreq);

/**
 * Type guard to check if a string is a valid changefreq value
 */
export function isValidChangeFreq(freq: string): freq is EnumChangefreq {
  return CHANGEFREQ.includes(freq as EnumChangefreq);
}

/**
 * Type guard to check if a string is a valid yes/no value
 */
export function isValidYesNo(yn: string): yn is EnumYesNo {
  return /^(?:YES|NO|[Yy]es|[Nn]o)$/.test(yn);
}

export function isValidPriority(priority: unknown): boolean {
  return (
    typeof priority === 'number' &&
    Number.isFinite(priority) &&
    priority >= LIMITS.MIN_PRIORITY &&
    priority <= LIMITS.MAX_PRIORITY
  );
}

/** Whether a number is written in digits only, unlike 1.5 or 1e+21 */
const isWholeNumber = (value: number): boolean =>
  (Number.isSafeInteger(value) && value >= 0) || /^\d+$/.test(String(value));

export function isValidVideoDuration(duration: number): boolean {
  return (
    isWholeNumber(duration) &&
    duration >= LIMITS.MIN_VIDEO_DURATION &&
    duration <= LIMITS.MAX_VIDEO_DURATION
  );
}

export function isValidVideoRating(rating: number): boolean {
  return (
    isFinite(rating) &&
    rating >= LIMITS.MIN_VIDEO_RATING &&
    rating <= LIMITS.MAX_VIDEO_RATING
  );
}

export function isValidVideoViewCount(count: number): boolean {
  return isWholeNumber(count) && count >= LIMITS.MIN_VIDEO_VIEW_COUNT;
}

const isRealDate = (date: string): boolean => {
  const day = date.slice(0, 10);
  // Date moves a day such as February 30 into the next month
  return (
    !Number.isNaN(Date.parse(date)) &&
    new Date(day).toISOString().startsWith(day)
  );
};

// Matches only dates that exist in every year, which saves the slower check
const ORDINARY_DATE_REGEX =
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|1\d|2[0-8])(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d))?$/;

const isW3CDate = (date: string): boolean =>
  ORDINARY_DATE_REGEX.test(date) ||
  (W3C_DATE_REGEX.test(date) && isRealDate(date));

export function isValidISODate(date: string): boolean {
  return LIMITS.ISO_DATE_REGEX.test(date) || isW3CDate(date);
}

export function getLinkHreflang(link: LinkItem): string | undefined {
  const hreflang: unknown = link.lang || link.hreflang;
  return typeof hreflang === 'string' && hreflang !== '' ? hreflang : undefined;
}

const surrogatePair = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g;

/**
 * Number of characters in `text`, counted the way XML Schema counts them, or 0
 * if it isn't a string
 */
export function characterCount(text: unknown): number {
  if (typeof text !== 'string') {
    return 0;
  }
  return text.length - (text.match(surrogatePair)?.length ?? 0);
}

export function hasLanguageOrMedia(link: LinkItem): boolean {
  return (
    getLinkHreflang(link) !== undefined ||
    (typeof link.media === 'string' && link.media !== '')
  );
}

/**
 * Type guard to check if a string is a valid allow/deny value
 */
export function isAllowDeny(ad: string): ad is EnumAllowDeny {
  return allowDeny.test(ad);
}

/**
 * Validates that a URL is well-formed and meets security requirements
 *
 * Security: This function enforces that URLs use safe protocols (http/https),
 * are within reasonable length limits (2048 chars per sitemaps.org spec),
 * and can be properly parsed. This prevents protocol injection attacks and
 * ensures compliance with sitemap specifications.
 *
 * @param paramName - The parameter name for error messages
 * @throws {InvalidURLError} If the URL is invalid (a subclass of InvalidHostnameError)
 */
export function validateURL(url: string, paramName: string): void {
  if (!url || typeof url !== 'string') {
    throw new InvalidURLError(url, `${paramName} must be a non-empty string`);
  }

  if (url.length > LIMITS.MAX_URL_LENGTH) {
    throw new InvalidURLError(
      url,
      `${paramName} exceeds maximum length of ${LIMITS.MAX_URL_LENGTH} characters`
    );
  }

  if (!LIMITS.URL_PROTOCOL_REGEX.test(url)) {
    throw new InvalidURLError(
      url,
      `${paramName} must use http:// or https:// protocol`
    );
  }

  try {
    new URL(url);
  } catch (err) {
    throw new InvalidURLError(
      url,
      `${paramName} is not a valid URL: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export function getURLError(
  url: string,
  paramName: string
): string | undefined {
  try {
    validateURL(url, paramName);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function isIterable(value: unknown): value is SitemapEntries {
  return (
    typeof value === 'object' &&
    value !== null &&
    (Symbol.asyncIterator in value || Symbol.iterator in value)
  );
}

export function validateEntry(entry: unknown): asserts entry is SitemapEntry {
  if (typeof entry === 'string') {
    // URL parsing removes line breaks, which would join the lines of a file
    if (!/[\r\n]/.test(entry.trim())) {
      return;
    }
  } else if (
    typeof entry === 'object' &&
    entry !== null &&
    'url' in entry &&
    entry.url !== undefined &&
    entry.url !== null
  ) {
    return;
  }
  const isFileChunk = typeof entry === 'string' || ArrayBuffer.isView(entry);
  throw new TypeError(
    isFileChunk
      ? 'Each entry must be one URL, got a chunk of text or bytes. To read URLs from a file, pass (await open(path)).readLines()'
      : `Each entry must be a URL or an object with a url, got ${entry === null ? 'null' : typeof entry}`
  );
}

export function validateEntries(
  entries: unknown
): asserts entries is SitemapEntries {
  if (isIterable(entries)) {
    return;
  }
  const hint =
    typeof entries === 'string'
      ? '. To read URLs from a file, pass (await open(path)).readLines()'
      : '';
  throw new TypeError(
    `entries must be an array, an iterable, or a function that returns one, got ${entries === null ? 'null' : typeof entries}${hint}`
  );
}

/**
 * Validates that a path doesn't contain path traversal sequences
 *
 * Security: This function prevents path traversal attacks by detecting
 * any occurrence of '..' in the path, whether it appears as '../', '/..',
 * or standalone. This prevents attackers from accessing files outside
 * the intended directory structure.
 *
 * @param paramName - The parameter name for error messages
 * @throws {InvalidPathError} If the path contains traversal sequences
 */
export function validatePath(path: string, paramName: string): void {
  if (!path || typeof path !== 'string') {
    throw new InvalidPathError(path, `${paramName} must be a non-empty string`);
  }

  if (isAbsolute(path)) {
    throw new InvalidPathError(
      path,
      `${paramName} must be a relative path (absolute paths are not allowed)`
    );
  }

  if (path.includes('..')) {
    throw new InvalidPathError(
      path,
      `${paramName} contains path traversal sequence (..)`
    );
  }

  const normalizedPath = path.replace(/\\/g, '/');
  const pathComponents = normalizedPath.split('/').filter((p) => p.length > 0);

  if (pathComponents.includes('..')) {
    throw new InvalidPathError(
      path,
      `${paramName} contains path traversal sequence (..)`
    );
  }

  if (path.includes('\0')) {
    throw new InvalidPathError(
      path,
      `${paramName} contains null byte character`
    );
  }
}

export function validateDestinationDir(destinationDir: string): void {
  if (!destinationDir || typeof destinationDir !== 'string') {
    throw new InvalidPathError(
      destinationDir,
      'destinationDir must be a non-empty string'
    );
  }

  if (destinationDir.includes('\0')) {
    throw new InvalidPathError(
      destinationDir,
      'destinationDir contains null byte character'
    );
  }
}

/**
 * Validates that a public base path is safe for URL construction
 *
 * Security: This function prevents path traversal attacks and validates
 * that the path is safe for use in URL construction within sitemap indexes.
 * It checks for '..' sequences, null bytes, and invalid whitespace that
 * could be used to manipulate URL structure or inject malicious content.
 *
 * @throws {InvalidPublicBasePathError} If the path is invalid
 */
export function validatePublicBasePath(publicBasePath: string): void {
  if (!publicBasePath || typeof publicBasePath !== 'string') {
    throw new InvalidPublicBasePathError(
      publicBasePath,
      'must be a non-empty string'
    );
  }

  if (publicBasePath.includes('..')) {
    throw new InvalidPublicBasePathError(
      publicBasePath,
      'contains path traversal sequence (..)'
    );
  }

  const normalizedPath = publicBasePath.replace(/\\/g, '/');
  const pathComponents = normalizedPath.split('/').filter((p) => p.length > 0);

  if (pathComponents.includes('..')) {
    throw new InvalidPublicBasePathError(
      publicBasePath,
      'contains path traversal sequence (..)'
    );
  }

  if (publicBasePath.includes('\0')) {
    throw new InvalidPublicBasePathError(
      publicBasePath,
      'contains null byte character'
    );
  }

  if (/[\r\n\t]/.test(publicBasePath)) {
    throw new InvalidPublicBasePathError(
      publicBasePath,
      'contains invalid whitespace characters'
    );
  }
}

/**
 * Validates that a limit is within acceptable range per sitemaps.org spec
 *
 * Security: This function enforces sitemap size limits (1-50,000 URLs per
 * sitemap) as specified by sitemaps.org. This prevents resource exhaustion
 * attacks and ensures compliance with search engine requirements.
 *
 * @throws {InvalidLimitError} If the limit is out of range
 */
export function validateLimit(limit: number): void {
  if (
    typeof limit !== 'number' ||
    !Number.isFinite(limit) ||
    Number.isNaN(limit)
  ) {
    throw new InvalidLimitError(limit);
  }

  if (
    limit < LIMITS.MIN_SITEMAP_ITEM_LIMIT ||
    limit > LIMITS.MAX_SITEMAP_ITEM_LIMIT
  ) {
    throw new InvalidLimitError(limit);
  }

  if (!Number.isInteger(limit)) {
    throw new InvalidLimitError(limit);
  }
}

export function validateSeconds(
  seconds: number,
  name: string,
  min: number
): void {
  if (!Number.isFinite(seconds) || seconds < min) {
    throw new RangeError(
      `${name} must be a finite number of seconds, at least ${min}, got ${seconds}`
    );
  }
}

export function isValidMaxEntries(n: number): boolean {
  return n === Infinity || (Number.isInteger(n) && n >= 0);
}

export function hasInvalidXMLChars(value: string): boolean {
  // search() ignores the regex's `g` flag and lastIndex, unlike test()
  return value.search(INVALID_XML_CHARS_REGEX) !== -1;
}

/**
 * Validates that an XSL URL is safe and well-formed
 *
 * Security: This function validates XSL stylesheet URLs to prevent
 * injection attacks. It blocks dangerous protocols and content patterns
 * that could be used for XSS or other attacks. The validation uses
 * case-insensitive matching to catch obfuscated attacks.
 *
 * @throws {InvalidXSLUrlError} If the URL is invalid
 */
export function validateXSLUrl(xslUrl: string): void {
  if (!xslUrl || typeof xslUrl !== 'string') {
    throw new InvalidXSLUrlError(xslUrl, 'must be a non-empty string');
  }

  if (xslUrl.length > LIMITS.MAX_URL_LENGTH) {
    throw new InvalidXSLUrlError(
      xslUrl,
      `exceeds maximum length of ${LIMITS.MAX_URL_LENGTH} characters`
    );
  }

  if (!LIMITS.URL_PROTOCOL_REGEX.test(xslUrl)) {
    throw new InvalidXSLUrlError(
      xslUrl,
      'must use http:// or https:// protocol'
    );
  }

  try {
    new URL(xslUrl);
  } catch (err) {
    throw new InvalidXSLUrlError(
      xslUrl,
      `is not a valid URL: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const lowerUrl = xslUrl.toLowerCase();

  if (lowerUrl.includes('<script')) {
    throw new InvalidXSLUrlError(
      xslUrl,
      'contains potentially malicious content (<script tag)'
    );
  }

  const dangerousProtocols = [
    'javascript:',
    'data:',
    'vbscript:',
    'file:',
    'about:',
  ];

  for (const protocol of dangerousProtocols) {
    if (lowerUrl.includes(protocol)) {
      throw new InvalidXSLUrlError(
        xslUrl,
        `contains dangerous protocol: ${protocol}`
      );
    }
  }

  const encodedPatterns = [
    '%3cscript',
    '%3c%73%63%72%69%70%74',
    'javascript%3a',
    'data%3a',
  ];

  for (const pattern of encodedPatterns) {
    if (lowerUrl.includes(pattern)) {
      throw new InvalidXSLUrlError(
        xslUrl,
        'contains URL-encoded malicious content'
      );
    }
  }

  if (hasInvalidXMLChars(xslUrl)) {
    throw new InvalidXSLUrlError(
      xslUrl,
      'contains characters that XML does not allow; percent-encode them in the URL'
    );
  }

  if (xslUrl.includes('"') || xslUrl.includes('<') || xslUrl.includes('>')) {
    throw new InvalidXSLUrlError(
      xslUrl,
      'contains unencoded XML special characters (" < >); percent-encode them in the URL'
    );
  }
}

const validAttributeNameRegex = /^[a-zA-Z_:][\w:.-]*$/;

export function validateAttributeName(name: string): void {
  if (!validAttributeNameRegex.test(name)) {
    throw new InvalidXMLAttributeNameError(name);
  }
}

const xmlReference = /&(?:amp|lt|gt|apos|quot|#(\d+)|#x([\da-fA-F]+));/g;

function isXMLCodePoint(code: number): boolean {
  return (
    code <= MAX_CODE_POINT && !hasInvalidXMLChars(String.fromCodePoint(code))
  );
}

function hasInvalidCharReference(value: string): boolean {
  return [...value.matchAll(xmlReference)].some(
    ([, dec, hex]) =>
      (dec !== undefined && !isXMLCodePoint(Number(dec))) ||
      (hex !== undefined && !isXMLCodePoint(parseInt(hex, 16)))
  );
}

function hasUnescapedAmpersand(value: string): boolean {
  return value.replace(xmlReference, '').includes('&');
}

const namespaceAttributeRegex = /^[a-zA-Z_][\w.-]*:[a-zA-Z_][\w.-]*="[^"<>]*"$/;

function rejectMaliciousNamespace(ns: string): void {
  const lowerNs = ns.toLowerCase();
  if (
    lowerNs.includes('<script') ||
    lowerNs.includes('javascript:') ||
    lowerNs.includes('data:text/html')
  ) {
    throw new Error(
      `Custom namespace contains potentially malicious content: ${ns.substring(0, 50)}`
    );
  }
}

function rejectMalformedNamespace(ns: string): void {
  if (!namespaceAttributeRegex.test(ns)) {
    throw new Error(
      `Invalid namespace format (must be prefix:name="value", e.g., xmlns:prefix="uri" or xsi:schemaLocation="..."): ${ns.substring(0, 50)}`
    );
  }
  if (hasInvalidXMLChars(ns) || hasInvalidCharReference(ns)) {
    throw new Error(
      `Custom namespace contains characters that XML does not allow: ${ns.substring(0, 50)}`
    );
  }
  if (hasUnescapedAmpersand(ns)) {
    throw new Error(
      `Custom namespace contains an unescaped "&" (write it as &amp;): ${ns.substring(0, 50)}`
    );
  }
}

function validateNamespaceUse(xmlns: NSArgs, custom: string[]): void {
  const names = new Set(
    NAMESPACE_PREFIXES.filter((p) => xmlns[p]).map((p) => `xmlns:${p}`)
  );
  for (const ns of custom) {
    const name = ns.slice(0, ns.indexOf('='));
    if (names.has(name)) {
      const builtIn = NAMESPACE_PREFIXES.find(
        (p) => xmlns[p] && name === `xmlns:${p}`
      );
      throw new Error(
        `Custom namespace declares ${name} more than once` +
          (builtIn
            ? `; remove it, or set xmlns.${builtIn} to false to replace the built-in declaration`
            : '')
      );
    }
    names.add(name);
  }
  for (const name of names) {
    const prefix = name.slice(0, name.indexOf(':'));
    // XML itself declares these two
    if (
      prefix !== 'xmlns' &&
      prefix !== 'xml' &&
      !names.has(`xmlns:${prefix}`)
    ) {
      throw new Error(
        `Custom namespace uses undeclared prefix "${prefix}" in ${name}; add xmlns:${prefix}="uri"`
      );
    }
  }
}

export function validateCustomNamespaces(xmlns: NSArgs): void {
  const custom = xmlns.custom!;
  if (!Array.isArray(custom)) {
    throw new Error('Custom namespaces must be an array');
  }

  if (custom.length > LIMITS.MAX_CUSTOM_NAMESPACES) {
    throw new Error(
      `Too many custom namespaces: ${custom.length} exceeds limit of ${LIMITS.MAX_CUSTOM_NAMESPACES}`
    );
  }

  for (const ns of custom) {
    if (typeof ns !== 'string' || ns.length === 0) {
      throw new Error('Custom namespace must be a non-empty string');
    }

    if (ns.length > LIMITS.MAX_NAMESPACE_LENGTH) {
      throw new Error(
        `Custom namespace exceeds maximum length of ${LIMITS.MAX_NAMESPACE_LENGTH} characters: ${ns.substring(0, 50)}...`
      );
    }

    rejectMaliciousNamespace(ns);
    rejectMalformedNamespace(ns);
  }

  validateNamespaceUse(xmlns, custom);
}

type Report = (error: Error) => void;

const HREFLANG_REGEX = /^[a-z]{1,8}(?:-[a-z\d]{1,8})*$/i;
const NEEDS_URL_ESCAPE_REGEX = /[^\w\-.~:/?#[\]@!$&'()*+,;=%]/;

// One UTF-16 code unit is at most three bytes, each escaped as %XX
const MAX_ESCAPED_LENGTH = 9;

function reportPageURL(url: string, report: Report): void {
  const { MIN_URL_LENGTH, MAX_URL_LENGTH, URL_PROTOCOL_REGEX } = LIMITS;
  if (
    !url.startsWith('https://') &&
    !url.startsWith('http://') &&
    !URL_PROTOCOL_REGEX.test(url)
  ) {
    report(new InvalidURLError(url, 'must use http:// or https:// protocol'));
    return;
  }
  // Most URLs are too short for escaping to matter, so skip the slow part
  if (
    url.length >= MIN_URL_LENGTH &&
    url.length * MAX_ESCAPED_LENGTH <= MAX_URL_LENGTH
  ) {
    return;
  }
  const { length } =
    NEEDS_URL_ESCAPE_REGEX.test(url) && URL.canParse(url)
      ? new URL(url).href
      : url;
  if (length < MIN_URL_LENGTH || length > MAX_URL_LENGTH) {
    report(
      new InvalidURLError(
        url,
        `must be ${MIN_URL_LENGTH} to ${MAX_URL_LENGTH} characters long, is ${length}`
      )
    );
  }
}

function reportDate(
  field: string,
  date: string | undefined,
  url: string,
  report: Report
): void {
  // JSON input can hold a number, which is written as an empty element
  if (date && (typeof date !== 'string' || !isW3CDate(date))) {
    report(new InvalidDate(url, field, date));
  }
}

const MAX_TEXT = LIMITS.MAX_PARSER_CHAR_DATA_LENGTH;
const NEWS_LENGTHS = { title: LIMITS.MAX_NEWS_TITLE_LENGTH };
const PUBLICATION_LENGTHS = { name: LIMITS.MAX_NEWS_NAME_LENGTH };

function reportTextParserDrops(
  tag: string,
  text: unknown,
  max: number,
  url: string,
  report: Report
): void {
  if (typeof text !== 'string' || text.length <= max) {
    return;
  }
  const parsedLength = characterCount(text.trim());
  if (parsedLength > max) {
    report(new InvalidFieldSize(url, tag, `${parsedLength} characters`, max));
  } else if (text.length > MAX_TEXT) {
    report(
      new InvalidFieldSize(url, tag, `${text.length} characters`, MAX_TEXT)
    );
  }
}

function reportEntriesParserDrops(
  field: string,
  list: unknown,
  max: number,
  url: string,
  report: Report
): void {
  if (Array.isArray(list) && list.length > max) {
    report(new InvalidFieldSize(url, field, `${list.length} entries`, max));
  }
}

const isElement = (tag: string): tag is TagNames => tag in TagNames;

function validate(
  subject: NewsItem | VideoItem | NewsItem['publication'],
  tagPrefix: 'news' | 'video',
  maxLengths: { [key: string]: number },
  url: string,
  report: Report
): void {
  for (const key of Object.keys(subject)) {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    const val = subject[key];
    const validator = validators[key];
    if (validator && !validator.test(val)) {
      report(new InvalidAttrValue(key, val, validator, url));
    }
    if (typeof val === 'string' && val.length > (maxLengths[key] ?? MAX_TEXT)) {
      const tag = `${tagPrefix}:${key}`;
      if (isElement(tag)) {
        reportTextParserDrops(
          tag,
          val,
          maxLengths[key] ?? MAX_TEXT,
          url,
          report
        );
      }
    }
  }
}

const handleError: ErrorHandler = loggingErrorHandler(defaultLogger);

/**
 * Verifies all data passed in will comply with sitemap spec.
 */
export function validateSMIOptions(
  conf: SitemapItem,
  level = ErrorLevel.WARN,
  errorHandler: ErrorHandler = handleError
): SitemapItem {
  if (!conf) {
    throw new NoConfigError();
  }

  if (level === ErrorLevel.SILENT) {
    return conf;
  }

  const { url, changefreq, priority, news, video, img, links } = conf;
  const report = (error: Error): void => errorHandler(error, level);

  if (!url) {
    errorHandler(new NoURLError(), level);
  } else {
    reportPageURL(url, report);
  }

  if (changefreq) {
    if (!isValidChangeFreq(changefreq)) {
      errorHandler(new ChangeFreqInvalidError(url, changefreq), level);
    }
  }

  if (priority !== undefined && priority !== null) {
    if (!isValidPriority(priority)) {
      errorHandler(new PriorityInvalidError(url, priority), level);
    }
  }

  if (Array.isArray(conf.links)) {
    conf.links.forEach((link): void => {
      const hreflang = getLinkHreflang(link);
      if (
        !hasLanguageOrMedia(link) ||
        (hreflang !== undefined && !HREFLANG_REGEX.test(hreflang))
      ) {
        errorHandler(
          new InvalidLinkHreflang(url, link.url, link.lang || link.hreflang),
          level
        );
      }
    });
  }

  if (news) {
    if (
      news.access &&
      news.access !== 'Registration' &&
      news.access !== 'Subscription'
    ) {
      errorHandler(new InvalidNewsAccessValue(url, news.access), level);
    }

    if (
      !news.publication ||
      !news.publication.name ||
      !news.publication.language ||
      !news.publication_date ||
      !news.title
    ) {
      errorHandler(new InvalidNewsFormat(url), level);
    }
    reportDate('news publication_date', news.publication_date, url, report);

    validate(news, 'news', NEWS_LENGTHS, url, report);
    validate(news.publication, 'news', PUBLICATION_LENGTHS, url, report);
  }

  if (video) {
    video.forEach((vid): void => {
      if (vid.duration !== undefined && !isValidVideoDuration(vid.duration)) {
        // null and '' aren't written, so they need no report
        if (String(vid.duration ?? '') !== '') {
          errorHandler(new InvalidVideoDuration(url, vid.duration), level);
        }
      }
      if (vid.rating !== undefined && !isValidVideoRating(vid.rating)) {
        errorHandler(new InvalidVideoRating(url, vid.title, vid.rating), level);
      }

      if (
        typeof vid !== 'object' ||
        !vid.thumbnail_loc ||
        !vid.title ||
        !vid.description
      ) {
        errorHandler(new InvalidVideoFormat(url), level);
      }

      if (!vid.content_loc && !vid.player_loc) {
        // Only Google's documentation requires this, so it's a warning even at
        // ErrorLevel.THROW
        errorHandler(new MissingVideoLocation(url, vid.title), ErrorLevel.WARN);
      }

      const titleLength = characterCount(vid.title);
      if (titleLength > LIMITS.MAX_VIDEO_TITLE_LENGTH) {
        errorHandler(new InvalidVideoTitle(url, titleLength), level);
      }

      const descriptionLength = characterCount(vid.description);
      if (descriptionLength > LIMITS.MAX_VIDEO_DESCRIPTION_LENGTH) {
        errorHandler(
          new InvalidVideoDescription(url, descriptionLength),
          level
        );
      }

      if (
        vid.view_count !== undefined &&
        !isValidVideoViewCount(vid.view_count)
      ) {
        errorHandler(new InvalidVideoViewCount(url, vid.view_count), level);
      }

      const { publication_date, expiration_date } = vid;
      reportDate('video publication_date', publication_date, url, report);
      reportDate('video expiration_date', expiration_date, url, report);

      if (vid.tag.length > LIMITS.MAX_TAGS_PER_VIDEO) {
        errorHandler(new InvalidVideoTagCount(url, vid.tag.length), level);
      }

      if (
        vid.category !== undefined &&
        characterCount(vid.category) > LIMITS.MAX_VIDEO_CATEGORY_LENGTH
      ) {
        errorHandler(
          new InvalidVideoCategory(url, characterCount(vid.category)),
          level
        );
      }

      if (
        vid.family_friendly !== undefined &&
        !isValidYesNo(vid.family_friendly)
      ) {
        errorHandler(
          new InvalidVideoFamilyFriendly(url, vid.family_friendly),
          level
        );
      }

      for (const field of [
        'requires_subscription',
        'live',
        'player_loc:allow_embed',
      ] as const) {
        const value = vid[field];
        if (value !== undefined && !isValidYesNo(value)) {
          errorHandler(new InvalidVideoYesNo(url, field, value), level);
        }
      }

      if (vid.restriction) {
        if (!validators.restriction.test(vid.restriction)) {
          errorHandler(
            new InvalidVideoRestriction(url, vid.restriction),
            level
          );
        }
        if (
          !vid['restriction:relationship'] ||
          !isAllowDeny(vid['restriction:relationship'])
        ) {
          errorHandler(
            new InvalidVideoRestrictionRelationship(
              url,
              vid['restriction:relationship']
            ),
            level
          );
        }
      }

      if (vid.platform && vid['platform:relationship'] === undefined) {
        errorHandler(
          new InvalidVideoPlatformRelationship(url, vid.platform),
          level
        );
      }

      if (
        (vid.price === '' && vid['price:type'] === undefined) ||
        (vid['price:type'] !== undefined && !isPriceType(vid['price:type']))
      ) {
        errorHandler(
          new InvalidVideoPriceType(url, vid['price:type'], vid.price),
          level
        );
      }
      if (
        vid['price:resolution'] !== undefined &&
        !isResolution(vid['price:resolution'])
      ) {
        errorHandler(
          new InvalidVideoResolution(url, vid['price:resolution']),
          level
        );
      }

      if (
        vid['price:currency'] !== undefined &&
        !validators['price:currency'].test(vid['price:currency'])
      ) {
        errorHandler(
          new InvalidVideoPriceCurrency(url, vid['price:currency']),
          level
        );
      }

      validate(vid, 'video', {}, url, report);
      for (const tag of vid.tag) {
        reportTextParserDrops('video:tag', tag, MAX_TEXT, url, report);
      }
    });
  }

  if (Array.isArray(img)) {
    const { MAX_IMAGE_CAPTION_LENGTH, MAX_IMAGE_TITLE_LENGTH } = LIMITS;
    for (const { url: loc, caption, geoLocation, title, license } of img) {
      reportTextParserDrops('image:loc', loc, MAX_TEXT, url, report);
      reportTextParserDrops(
        'image:caption',
        caption,
        MAX_IMAGE_CAPTION_LENGTH,
        url,
        report
      );

      reportTextParserDrops(
        'image:geo_location',
        geoLocation,
        MAX_TEXT,
        url,
        report
      );

      reportTextParserDrops(
        'image:title',
        title,
        MAX_IMAGE_TITLE_LENGTH,
        url,
        report
      );
      reportTextParserDrops('image:license', license, MAX_TEXT, url, report);
    }
  }

  reportEntriesParserDrops('img', img, LIMITS.MAX_IMAGES_PER_URL, url, report);
  reportEntriesParserDrops(
    'video',
    video,
    LIMITS.MAX_VIDEOS_PER_URL,
    url,
    report
  );

  reportEntriesParserDrops(
    'links',
    links,
    LIMITS.MAX_LINKS_PER_URL,
    url,
    report
  );

  return conf;
}
