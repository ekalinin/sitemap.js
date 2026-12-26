/* eslint-disable @typescript-eslint/no-explicit-any */
/*!
 * Sitemap
 * Copyright(c) 2011 Eugene Kalinin
 * MIT Licensed
 */
import { MAX_SHOWN_URL_LENGTH } from './constants.js';

/**
 * URL in SitemapItem does not exist
 */
export class NoURLError extends Error {
  constructor(message?: string) {
    super(message || 'URL is required');
    this.name = 'NoURLError';
    Error.captureStackTrace(this, NoURLError);
  }
}

/**
 * Config was not passed to SitemapItem constructor
 */
export class NoConfigError extends Error {
  constructor(message?: string) {
    super(message || 'SitemapItem requires a configuration');
    this.name = 'NoConfigError';
    Error.captureStackTrace(this, NoConfigError);
  }
}

/**
 * changefreq property in sitemap is invalid
 */
export class ChangeFreqInvalidError extends Error {
  constructor(url: string, changefreq: any) {
    super(`${url}: changefreq "${changefreq}" is invalid`);
    this.name = 'ChangeFreqInvalidError';
    Error.captureStackTrace(this, ChangeFreqInvalidError);
  }
}

/**
 * priority property in sitemap is invalid
 */
export class PriorityInvalidError extends Error {
  constructor(url: string, priority: any) {
    super(
      `${url}: priority "${priority}" must be a number between 0 and 1 inclusive`
    );
    this.name = 'PriorityInvalidError';
    Error.captureStackTrace(this, PriorityInvalidError);
  }
}

export class InvalidVideoFormat extends Error {
  constructor(url: string) {
    super(
      `${url} video must include thumbnail_loc, title and description fields for videos`
    );
    this.name = 'InvalidVideoFormat';
    Error.captureStackTrace(this, InvalidVideoFormat);
  }
}

export class MissingVideoLocation extends Error {
  constructor(url: string, title: string) {
    super(
      `${url}: video "${title}" has neither content_loc nor player_loc. Google requires one of the two.`
    );
    this.name = 'MissingVideoLocation';
    Error.captureStackTrace(this, MissingVideoLocation);
  }
}

export class InvalidVideoDuration extends Error {
  constructor(url: string, duration: any) {
    super(
      `${url} duration "${duration}" must be an integer of seconds between 0 and 28800`
    );
    this.name = 'InvalidVideoDuration';
    Error.captureStackTrace(this, InvalidVideoDuration);
  }
}

export class InvalidVideoDescription extends Error {
  constructor(url: string, length: number) {
    const message = `${url}: video description is too long ${length} vs limit of 2048 characters.`;
    super(message);
    this.name = 'InvalidVideoDescription';
    Error.captureStackTrace(this, InvalidVideoDescription);
  }
}

export class InvalidVideoRating extends Error {
  constructor(url: string, title: any, rating: any) {
    super(
      `${url}: video "${title}" rating "${rating}" must be between 0 and 5 inclusive`
    );
    this.name = 'InvalidVideoRating';
    Error.captureStackTrace(this, InvalidVideoRating);
  }
}

export class InvalidAttrValue extends Error {
  constructor(key: string, val: any, validator: RegExp, url?: string) {
    super(
      (url ? `${url}: ` : '') +
        '"' +
        val +
        '" tested against: ' +
        validator +
        ' is not a valid value for attr: "' +
        key +
        '"'
    );
    this.name = 'InvalidAttrValue';
    Error.captureStackTrace(this, InvalidAttrValue);
  }
}

export class InvalidAttr extends Error {
  constructor(key: string) {
    super('"' + key + '" is malformed');
    this.name = 'InvalidAttr';
    Error.captureStackTrace(this, InvalidAttr);
  }
}

export class InvalidNewsFormat extends Error {
  constructor(url: string) {
    super(
      `${url} News must include publication, publication name, publication language, title, and publication_date for news`
    );
    this.name = 'InvalidNewsFormat';
    Error.captureStackTrace(this, InvalidNewsFormat);
  }
}

export class InvalidNewsAccessValue extends Error {
  constructor(url: string, access: any) {
    super(
      `${url} News access "${access}" must be either Registration, Subscription or not be present`
    );
    this.name = 'InvalidNewsAccessValue';
    Error.captureStackTrace(this, InvalidNewsAccessValue);
  }
}

export class XMLLintUnavailable extends Error {
  constructor(message?: string) {
    super(
      message || 'xmlLint is not installed. XMLLint is required to validate'
    );
    this.name = 'XMLLintUnavailable';
    Error.captureStackTrace(this, XMLLintUnavailable);
  }
}

export class InvalidVideoTitle extends Error {
  constructor(url: string, length: number) {
    super(`${url}: video title is too long ${length} vs 100 character limit`);
    this.name = 'InvalidVideoTitle';
    Error.captureStackTrace(this, InvalidVideoTitle);
  }
}

export class InvalidVideoViewCount extends Error {
  constructor(url: string, count: number) {
    super(
      `${url}: video view count must be positive and a whole number, view count was ${count}`
    );
    this.name = 'InvalidVideoViewCount';
    Error.captureStackTrace(this, InvalidVideoViewCount);
  }
}

export class InvalidVideoTagCount extends Error {
  constructor(url: string, count: number) {
    super(`${url}: video can have no more than 32 tags, this has ${count}`);
    this.name = 'InvalidVideoTagCount';
    Error.captureStackTrace(this, InvalidVideoTagCount);
  }
}

export class InvalidVideoCategory extends Error {
  constructor(url: string, count: number) {
    super(
      `${url}: video category can only be 256 characters but was passed ${count}`
    );
    this.name = 'InvalidVideoCategory';
    Error.captureStackTrace(this, InvalidVideoCategory);
  }
}

export class InvalidVideoFamilyFriendly extends Error {
  constructor(url: string, fam: string) {
    super(
      `${url}: video family friendly must be yes or no, was passed "${fam}"`
    );
    this.name = 'InvalidVideoFamilyFriendly';
    Error.captureStackTrace(this, InvalidVideoFamilyFriendly);
  }
}

export class InvalidVideoYesNo extends Error {
  constructor(url: string, field: string, value: string) {
    super(`${url}: video ${field} must be yes or no, was passed "${value}"`);
    this.name = 'InvalidVideoYesNo';
    Error.captureStackTrace(this, InvalidVideoYesNo);
  }
}

/**
 * A field has more text, or a list more entries, than the parsers keep.
 * `size` includes the unit, such as `201 characters`.
 */
export class InvalidFieldSize extends Error {
  constructor(url: string, field: string, size: string, max: number) {
    super(`${url}: ${field} has ${size}, but the limit is ${max}`);
    this.name = 'InvalidFieldSize';
    Error.captureStackTrace(this, InvalidFieldSize);
  }
}

/**
 * An alternate link has no `lang`, `hreflang` or `media`, or its language isn't
 * a language code
 */
export class InvalidLinkHreflang extends Error {
  constructor(url: string, href: string, value: unknown) {
    super(
      `${url}: alternate link to "${href}" needs a lang or hreflang such as "en-GB" or "x-default" (was passed "${String(value)}") or a media string`
    );
    this.name = 'InvalidLinkHreflang';
    Error.captureStackTrace(this, InvalidLinkHreflang);
  }
}

export class InvalidVideoRestriction extends Error {
  constructor(url: string, code: string) {
    super(
      `${url}: video restriction must be one or more two letter country codes. Was passed "${code}"`
    );
    this.name = 'InvalidVideoRestriction';
    Error.captureStackTrace(this, InvalidVideoRestriction);
  }
}

export class InvalidVideoRestrictionRelationship extends Error {
  constructor(url: string, val?: string) {
    super(
      `${url}: video restriction relationship must be either allow or deny. Was passed "${val}"`
    );
    this.name = 'InvalidVideoRestrictionRelationship';
    Error.captureStackTrace(this, InvalidVideoRestrictionRelationship);
  }
}

export class InvalidVideoPlatformRelationship extends Error {
  constructor(url: string, platform: string) {
    super(
      `${url}: video platform "${platform}" needs a platform:relationship of allow or deny`
    );
    this.name = 'InvalidVideoPlatformRelationship';
    Error.captureStackTrace(this, InvalidVideoPlatformRelationship);
  }
}

/** A date of a video or news item is not a real W3C Datetime */
export class InvalidDate extends Error {
  constructor(url: string, field: string, value: string) {
    super(
      `${url}: ${field} must be a W3C date, such as 2026-12-01 or 2026-12-01T10:20:00Z, was passed "${value}"`
    );
    this.name = 'InvalidDate';
    Error.captureStackTrace(this, InvalidDate);
  }
}

export class InvalidVideoPriceType extends Error {
  constructor(url: string, priceType?: string, price?: string) {
    super(
      priceType === undefined && price === ''
        ? `${url}: video priceType is required when price is not provided`
        : `${url}: video price type "${priceType}" is not "rent" or "purchase"`
    );
    this.name = 'InvalidVideoPriceType';
    Error.captureStackTrace(this, InvalidVideoPriceType);
  }
}

export class InvalidVideoResolution extends Error {
  constructor(url: string, resolution: string) {
    super(`${url}: video price resolution "${resolution}" is not hd or sd`);
    this.name = 'InvalidVideoResolution';
    Error.captureStackTrace(this, InvalidVideoResolution);
  }
}

export class InvalidVideoPriceCurrency extends Error {
  constructor(url: string, currency: string) {
    super(
      `${url}: video price currency "${currency}" must be a three capital letter abbrieviation for the country currency`
    );
    this.name = 'InvalidVideoPriceCurrency';
    Error.captureStackTrace(this, InvalidVideoPriceCurrency);
  }
}

export class EmptyStream extends Error {
  constructor() {
    super(
      'You have ended the stream before anything was written. streamToPromise MUST be called before ending the stream.'
    );
    this.name = 'EmptyStream';
    Error.captureStackTrace(this, EmptyStream);
  }
}

/**
 * @deprecated No longer thrown: since 10.0.0, `SitemapStream` emits an empty
 * `<urlset>` when it ends without items. Kept so existing imports still resolve.
 */
export class EmptySitemap extends Error {
  constructor() {
    super('You ended the stream without writing anything.');
    this.name = 'EmptySitemap';
    Error.captureStackTrace(this, EmptySitemap);
  }
}

export class InvalidPathError extends Error {
  constructor(path: string, reason: string) {
    super(`Invalid path "${path}": ${reason}`);
    this.name = 'InvalidPathError';
    Error.captureStackTrace(this, InvalidPathError);
  }
}

export class InvalidHostnameError extends Error {
  constructor(hostname: string, reason: string) {
    super(`Invalid hostname "${hostname}": ${reason}`);
    this.name = 'InvalidHostnameError';
    Error.captureStackTrace(this, InvalidHostnameError);
  }
}

/**
 * A URL failed validateURL. Extends InvalidHostnameError so existing
 * `instanceof InvalidHostnameError` checks keep working; the offending value
 * is truncated so attacker-sized input is not copied into every message.
 */
export class InvalidURLError extends InvalidHostnameError {
  constructor(url: string, reason: string) {
    super(url, reason);
    const shown =
      typeof url === 'string' && url.length > MAX_SHOWN_URL_LENGTH
        ? `${url.substring(0, MAX_SHOWN_URL_LENGTH)}...`
        : url;
    this.message = `Invalid URL "${shown}": ${reason}`;
    this.name = 'InvalidURLError';
    Error.captureStackTrace(this, InvalidURLError);
  }
}

export class InvalidLimitError extends Error {
  constructor(limit: any) {
    super(
      `Invalid limit "${limit}": must be an integer between 1 and 50000 (per sitemaps.org spec)`
    );
    this.name = 'InvalidLimitError';
    Error.captureStackTrace(this, InvalidLimitError);
  }
}

export class InvalidPublicBasePathError extends Error {
  constructor(publicBasePath: string, reason: string) {
    super(`Invalid publicBasePath "${publicBasePath}": ${reason}`);
    this.name = 'InvalidPublicBasePathError';
    Error.captureStackTrace(this, InvalidPublicBasePathError);
  }
}

export class InvalidXSLUrlError extends Error {
  constructor(xslUrl: string, reason: string) {
    super(`Invalid xslUrl "${xslUrl}": ${reason}`);
    this.name = 'InvalidXSLUrlError';
    Error.captureStackTrace(this, InvalidXSLUrlError);
  }
}

export class InvalidXMLAttributeNameError extends Error {
  constructor(attributeName: string) {
    super(
      `Invalid XML attribute name "${attributeName}": must contain only alphanumeric characters, hyphens, underscores, and colons`
    );
    this.name = 'InvalidXMLAttributeNameError';
    Error.captureStackTrace(this, InvalidXMLAttributeNameError);
  }
}
