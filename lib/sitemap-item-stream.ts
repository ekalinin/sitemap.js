import { Transform, type TransformCallback } from 'node:stream';
import {
  type SitemapItem,
  type SitemapItemStreamOptions,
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
import { toError } from './utils.js';
import { getLinkHreflang } from './validation.js';

/** Writes the fields of one video, image, news or publication */
function pushFields(
  parts: string[],
  rows: typeof VIDEO_FIELDS,
  values: StringObj
): void {
  for (const row of rows) {
    const { tag, write, toText, attrs, fixedAttrs } = row;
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
        (write === 'ifDefined' && value === undefined))
    ) {
      continue;
    }
    const content = toText ? toText(value) : value;
    if (!attrs && !fixedAttrs) {
      parts.push(
        typeof content === 'string'
          ? row.open + text(content) + row.close
          : element(tag, content)
      );
      continue;
    }
    const attributes: StringObj = { ...fixedAttrs };
    for (const attr of attrs ?? []) {
      if (values[attr.key] !== undefined) {
        attributes[attr.name] = values[attr.key];
      }
    }
    parts.push(element(tag, attributes, content));
  }
}

/**
 * Serializes one normalized sitemap item to its `<url>` element. Throws if
 * the item can't be written, such as a video attribute that isn't a string.
 * Drops an alternate link with no `lang` or `hreflang`.
 *
 * @param item - A normalized item, as `normalizeURL` returns
 * @returns The `<url>…</url>` XML for the item
 */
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
    // A non-number reaches here only when validation let it through (WARN
    // or SILENT), so write it as given, like any other invalid value.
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
    const hreflang = getLinkHreflang(link);
    // A link with no language reaches here only when validation let it
    // through (WARN or SILENT). Drop it: written without hreflang, it would
    // be the androidLink markup and parse back as one.
    if (hreflang === undefined) {
      return;
    }
    parts.push(
      element(TagNames['xhtml:link'], {
        rel: 'alternate',
        hreflang,
        href: link.url,
      })
    );
  });

  if (item.expires) {
    parts.push(element(TagNames.expires, new Date(item.expires).toISOString()));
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

  // Image handling
  item.img.forEach((image): void => {
    parts.push(otag(TagNames['image:image']));
    pushFields(parts, IMAGE_FIELDS, image);
    parts.push(ctag(TagNames['image:image']));
  });

  parts.push(ctag(TagNames.url));

  return parts.join('');
}

export type { SitemapItemStreamOptions };

/**
 * Takes a stream of SitemapItemOptions and spits out xml for each
 * @example
 * // writes <url><loc>https://example.com</loc><url><url><loc>https://example.com/2</loc><url>
 * const smis = new SitemapItemStream({level: 'warn'})
 * smis.pipe(writestream)
 * smis.write({url: 'https://example.com', img: [], video: [], links: []})
 * smis.write({url: 'https://example.com/2', img: [], video: [], links: []})
 * smis.end()
 * @param level - Error level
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
    // Report a serialization failure as a stream error. Thrown here, it
    // would escape write(), and crash the process when the stream is piped.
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
