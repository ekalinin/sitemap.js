import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  EnumAllowDeny,
  EnumChangefreq,
  EnumYesNo,
  ErrorLevel,
  parseSitemap,
  SitemapStream,
} from '../dist/index.js';
import type {
  SitemapItem,
  SitemapItemLoose,
  VideoItem,
  VideoItemLoose,
} from '../dist/index.js';

type EveryField<T> = T extends string | number | boolean
  ? T
  : T extends (infer Element)[]
    ? EveryField<Element>[]
    : { [Field in keyof T]-?: EveryField<T[Field]> };

const date = '2026-12-20T10:00:00.000Z';

// A new field in lib/types.ts fails `npm run test:typecheck` until it has a
// value here. The test then fails until lib/sitemap-item-stream.ts writes the
// field and lib/sitemap-parser.ts reads it.
const item: EveryField<SitemapItem> = {
  url: 'https://example.com/page',
  lastmod: date,
  changefreq: EnumChangefreq.WEEKLY,
  priority: 0.123,
  fullPrecisionPriority: true,
  expires: date,
  androidLink: 'android-app://com.example/page',
  ampLink: 'https://example.com/amp',
  news: {
    access: 'Registration',
    publication: { name: 'The Example Times', language: 'en' },
    genres: 'PressRelease, Blog',
    publication_date: date,
    title: 'News title',
    keywords: 'business, merger',
    stock_tickers: 'NASDAQ:A, NASDAQ:B',
  },
  img: [
    {
      url: 'https://example.com/image.jpg',
      caption: 'Image caption',
      title: 'Image title',
      geoLocation: 'Limerick, Ireland',
      license: 'https://example.com/license',
    },
  ],
  video: [
    {
      thumbnail_loc: 'https://example.com/thumbnail.jpg',
      title: 'Video title',
      description: 'Video description',
      content_loc: 'https://example.com/video.mp4',
      player_loc: 'https://example.com/player',
      'player_loc:autoplay': 'ap=1',
      'player_loc:allow_embed': EnumYesNo.yes,
      duration: 600,
      expiration_date: date,
      rating: 2.5,
      view_count: 1234,
      publication_date: date,
      tag: ['Baking'],
      category: 'Cooking',
      family_friendly: EnumYesNo.yes,
      restriction: 'IE GB US CA',
      'restriction:relationship': EnumAllowDeny.ALLOW,
      gallery_loc: 'https://example.com/gallery',
      'gallery_loc:title': 'Gallery title',
      price: '1.99',
      'price:resolution': 'HD',
      'price:currency': 'EUR',
      'price:type': 'rent',
      requires_subscription: EnumYesNo.no,
      uploader: 'GrillyMcGrillerson',
      'uploader:info': 'https://example.com/uploader',
      platform: 'web mobile',
      'platform:relationship': EnumAllowDeny.DENY,
      id: 'video-id',
      live: EnumYesNo.no,
    },
  ],
  links: [
    { lang: 'en', hreflang: 'en-us', url: 'https://example.com/en' },
    { lang: 'de', hreflang: 'de-at', url: 'https://example.com/de' },
  ],
};

// The fields that don't read back as written. Adding one here is a decision to
// lose it.
const expected: Partial<SitemapItem> = {
  ...item,
  // The writer uses `hreflang` only if there is no `lang`
  links: item.links.map(({ lang, url }) => ({ lang, url })),
};
delete expected.fullPrecisionPriority;
delete expected.expires;

// Fails `npm run test:typecheck` if callers can't pass a field of the strict
// types, because the type that callers use doesn't have it
type MustBeNever<T extends never> = T;
export type MissingFromLooseTypes = MustBeNever<
  | Exclude<keyof SitemapItem, keyof SitemapItemLoose>
  | Exclude<keyof VideoItem, keyof VideoItemLoose>
>;

describe('sitemap item fields', () => {
  it('writes every field and reads it back', async () => {
    const xml = Readable.from([item]).compose(
      new SitemapStream({ level: ErrorLevel.THROW })
    );
    const [parsed] = await parseSitemap(Readable.from(xml));
    assert.deepStrictEqual(parsed, expected);
  });
});
