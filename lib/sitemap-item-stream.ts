import {
  Transform,
  type TransformOptions,
  type TransformCallback,
} from 'node:stream';
import {
  type SitemapItem,
  ErrorLevel,
  TagNames,
  type StringObj,
} from './types.js';
import {
  IMAGE_FIELDS,
  NEWS_FIELDS,
  PUBLICATION_FIELDS,
  VIDEO_FIELDS,
} from './item-fields.js';
import { element, otag, ctag, text } from './sitemap-xml.js';
import { formatSitemapDate, toError } from './utils.js';
import { hasLanguageOrMedia, validators } from './validation.js';

function hasOnlyValidAttrs(
  { attrs = [] }: (typeof VIDEO_FIELDS)[number],
  values: StringObj
): boolean {
  const set = attrs.filter(({ key }) => values[key] !== undefined);
  return (
    set.length > 0 &&
    set.every(({ key }) => {
      const value: unknown = values[key];
      return typeof value === 'string' && validators[key].test(value);
    })
  );
}

function pushFields(
  parts: string[],
  rows: typeof VIDEO_FIELDS,
  values: StringObj
): void {
  for (const row of rows) {
    const { tag, write, toText, attrs, writeOnlyAttrs } = row;
    const value = values[row.key];
    if (write === 'each') {
      if (value && value.length > 0) {
        for (const entry of value) {
          parts.push(element(tag, entry));
        }
      }
      continue;
    }
    if (
      !value &&
      (write === 'ifTruthy' ||
        (write === 'ifTruthyOrZero' && value !== 0) ||
        (write === 'ifTruthyOrHasAttr' &&
          (value !== '' || !hasOnlyValidAttrs(row, values))) ||
        (write === 'ifDefined' && value === undefined))
    ) {
      continue;
    }
    const content = toText ? toText(value) : value;
    if (!attrs && !writeOnlyAttrs) {
      parts.push(
        typeof content === 'string'
          ? row.open + text(content) + row.close
          : element(tag, content)
      );
      continue;
    }
    const attributes: StringObj = { ...writeOnlyAttrs };
    for (const attr of attrs ?? []) {
      if (values[attr.key] !== undefined) {
        attributes[attr.name] = values[attr.key];
      }
    }
    parts.push(element(tag, attributes, content));
  }
}

export function sitemapItemToXML(item: SitemapItem): string {
  const parts: string[] = [];
  parts.push(otag(TagNames.url));
  parts.push(element(TagNames.loc, item.url));

  if (item.lastmod) {
    parts.push(element(TagNames.lastmod, item.lastmod));
  }

  if (item.changefreq) {
    parts.push(element(TagNames.changefreq, item.changefreq));
  }

  if (item.priority !== undefined && item.priority !== null) {
    if (typeof item.priority !== 'number' || item.fullPrecisionPriority) {
      parts.push(element(TagNames.priority, String(item.priority)));
    } else {
      parts.push(element(TagNames.priority, item.priority.toFixed(1)));
    }
  }

  item.video.forEach((video) => {
    parts.push(otag(TagNames['video:video']));
    pushFields(parts, VIDEO_FIELDS, video);
    parts.push(ctag(TagNames['video:video']));
  });

  item.links.forEach((link) => {
    if (!hasLanguageOrMedia(link)) {
      return;
    }
    const hreflang = link.lang || link.hreflang;
    parts.push(
      element(TagNames['xhtml:link'], {
        rel: 'alternate',
        ...(hreflang && { hreflang }),
        ...(link.media && { media: link.media }),
        href: link.url,
      })
    );
  });

  if (item.expires) {
    parts.push(element(TagNames.expires, formatSitemapDate(item.expires)));
  }

  if (item.androidLink) {
    parts.push(
      element(TagNames['xhtml:link'], {
        rel: 'alternate',
        href: item.androidLink,
      })
    );
  }

  if (item.ampLink) {
    parts.push(
      element(TagNames['xhtml:link'], {
        rel: 'amphtml',
        href: item.ampLink,
      })
    );
  }

  if (item.news) {
    parts.push(otag(TagNames['news:news']));
    parts.push(otag(TagNames['news:publication']));
    pushFields(parts, PUBLICATION_FIELDS, item.news.publication);
    parts.push(ctag(TagNames['news:publication']));
    pushFields(parts, NEWS_FIELDS, item.news);
    parts.push(ctag(TagNames['news:news']));
  }

  item.img.forEach((image): void => {
    parts.push(otag(TagNames['image:image']));
    pushFields(parts, IMAGE_FIELDS, image);
    parts.push(ctag(TagNames['image:image']));
  });

  parts.push(ctag(TagNames.url));

  return parts.join('');
}

export interface SitemapItemStreamOptions extends TransformOptions {
  level?: ErrorLevel;
}

/**
 * Takes a stream of SitemapItemOptions and spits out xml for each
 * @example
 * // writes <url><loc>https://example.com</loc><url><url><loc>https://example.com/2</loc><url>
 * const smis = new SitemapItemStream({level: 'warn'})
 * smis.pipe(writestream)
 * smis.write({url: 'https://example.com', img: [], video: [], links: []})
 * smis.write({url: 'https://example.com/2', img: [], video: [], links: []})
 * smis.end()
 */
export class SitemapItemStream extends Transform {
  level: ErrorLevel;
  constructor(opts: SitemapItemStreamOptions = { level: ErrorLevel.WARN }) {
    super({ ...opts, objectMode: true });
    this.level = opts.level || ErrorLevel.WARN;
  }

  _transform(
    item: SitemapItem,
    encoding: string,
    callback: TransformCallback
  ): void {
    let xml: string;
    try {
      xml = sitemapItemToXML(item);
    } catch (err) {
      callback(toError(err));
      return;
    }
    callback(null, xml);
  }
}
