import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import * as sitemap from '../dist/index.js';
// @ts-expect-error internal, not re-exported by index.ts
import type { SitemapFileOptions } from '../dist/index.js';
// @ts-expect-error internal, not re-exported by index.ts
import type { SaxParserStreamConfig } from '../dist/index.js';
// @ts-expect-error internal, not re-exported by index.ts
import type { CharDataBuffer, CharDataHandlers } from '../dist/index.js';
import type {
  Logger,
  SaxParserStreamOptions,
  SitemapItemLoose,
  XMLToSitemapIndexItemStreamOptions,
  XMLToSitemapItemStreamOptions,
} from '../dist/index.js';

describe('public API', () => {
  it('exports the enums from lib/types.ts', () => {
    assert.strictEqual(sitemap.ErrorLevel.WARN, 'warn');
    assert.strictEqual(sitemap.EnumChangefreq.DAILY, 'daily');
    assert.strictEqual(sitemap.EnumYesNo.YES, 'YES');
    assert.strictEqual(sitemap.EnumAllowDeny.ALLOW, 'allow');
    assert.strictEqual(sitemap.TagNames.loc, 'loc');
    assert.strictEqual(sitemap.IndexTagNames.sitemap, 'sitemap');
  });

  it('allows exactly the changefreq values that the sitemap schema defines', () => {
    const xsd = readFileSync('./schema/sitemap.xsd', 'utf8');
    const type =
      /<xsd:simpleType name="tChangeFreq">.*?<\/xsd:simpleType>/s.exec(xsd);
    const values = [
      ...(type?.[0] ?? '').matchAll(/<xsd:enumeration value="([^"]*)"/g),
    ].map((match) => match[1]);
    assert.deepStrictEqual(
      Object.values(sitemap.EnumChangefreq).sort(),
      values.sort()
    );
  });

  it('exports exactly the public runtime API', () => {
    assert.deepStrictEqual(Object.keys(sitemap).sort(), [
      'ChangeFreqInvalidError',
      'DEFAULT_SITEMAP_ITEM_LIMIT',
      'EmptySitemap',
      'EmptyStream',
      'EnumAllowDeny',
      'EnumChangefreq',
      'EnumYesNo',
      'ErrorLevel',
      'IndexObjectStreamToJSON',
      'IndexTagNames',
      'InvalidAttr',
      'InvalidAttrValue',
      'InvalidDate',
      'InvalidFieldSize',
      'InvalidHostnameError',
      'InvalidLimitError',
      'InvalidLinkHreflang',
      'InvalidNewsAccessValue',
      'InvalidNewsFormat',
      'InvalidPathError',
      'InvalidPublicBasePathError',
      'InvalidURLError',
      'InvalidVideoCategory',
      'InvalidVideoDescription',
      'InvalidVideoDuration',
      'InvalidVideoFamilyFriendly',
      'InvalidVideoFormat',
      'InvalidVideoPlatformRelationship',
      'InvalidVideoPriceCurrency',
      'InvalidVideoPriceType',
      'InvalidVideoRating',
      'InvalidVideoResolution',
      'InvalidVideoRestriction',
      'InvalidVideoRestrictionRelationship',
      'InvalidVideoTagCount',
      'InvalidVideoTitle',
      'InvalidVideoViewCount',
      'InvalidVideoYesNo',
      'InvalidXMLAttributeNameError',
      'InvalidXSLUrlError',
      'LIMITS',
      'MissingVideoLocation',
      'NoConfigError',
      'NoURLError',
      'ObjectStreamToJSON',
      'PriorityInvalidError',
      'ReadlineStream',
      'SitemapAndIndexStream',
      'SitemapIndexStream',
      'SitemapItemStream',
      'SitemapStream',
      'TagNames',
      'XMLLintUnavailable',
      'XMLToSitemapIndexStream',
      'XMLToSitemapItemStream',
      'isAllowDeny',
      'isPriceType',
      'isResolution',
      'isValidChangeFreq',
      'isValidYesNo',
      'lineSeparatedURLsToSitemapOptions',
      'mergeStreams',
      'normalizeURL',
      'parseSitemap',
      'parseSitemapIndex',
      'renderSitemap',
      'serveSitemap',
      'simpleSitemapAndIndex',
      'streamToPromise',
      'validateLimit',
      'validatePath',
      'validatePublicBasePath',
      'validateSMIOptions',
      'validateURL',
      'validateXSLUrl',
      'validators',
      'writeSitemap',
      'xmlLint',
    ]);
  });
});

export async function entriesTypes(): Promise<void> {
  const hostname = 'https://example.com';
  async function* cursor(): AsyncGenerator<{ url: string }> {
    yield { url: '/a' };
  }
  await sitemap.renderSitemap({ hostname, entries: ['/', { url: '/b' }] });
  await sitemap.writeSitemap({ hostname, dir: 'out', entries: cursor() });
  await sitemap.writeSitemap({ hostname, dir: 'out', entries: cursor });
  await sitemap.writeSitemap({
    hostname,
    sitemapHostname: 'https://cdn.example.com',
    dir: 'out',
    entries: cursor(),
  });
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- checks the types only
  createServer(sitemap.serveSitemap({ hostname, entries: cursor }));
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- checks the types only
  createServer(sitemap.serveSitemap({ hostname, entries: async () => ['/'] }));
  const readme = { url: '/blog', changefreq: 'daily', priority: 0.7 } as const;
  await sitemap.renderSitemap({ hostname, entries: ['/', readme] });
  await sitemap.renderSitemap({
    hostname,
    entries: ['/', '/about', { url: '/blog', changefreq: 'daily' }],
  });

  sitemap.serveSitemap({
    hostname,
    entries: async () => ['/', { url: '/blog', changefreq: 'daily' }],
  });
  const item: SitemapItemLoose = { url: '/blog', changefreq: 'daily' };
  item.changefreq = sitemap.EnumChangefreq.WEEKLY;
  // @ts-expect-error not a changefreq in the sitemap schema
  item.changefreq = 'dayly';
  const [parsed] = await sitemap.parseSitemap(Readable.from(['<urlset/>']));
  parsed.changefreq satisfies sitemap.EnumChangefreq | undefined;
  new sitemap.SitemapStream().write(parsed);
  // @ts-expect-error a file path is not a list of entries
  await sitemap.writeSitemap({ hostname, dir: 'out', entries: 'urls.txt' });
  // @ts-expect-error a generator object can be read only once
  sitemap.serveSitemap({ hostname, entries: cursor() });
  // @ts-expect-error hostname is required
  await sitemap.renderSitemap({ entries: ['/'] });
  // @ts-expect-error a string can't be split, so limit has no meaning
  await sitemap.renderSitemap({ hostname, entries: ['/'], limit: 10 });
}

declare module '../dist/index.js' {
  interface XMLToSitemapItemStreamOptions {
    addedByCaller?: true;
  }
  interface XMLToSitemapIndexItemStreamOptions {
    addedByCaller?: true;
  }
}
export const mergedOptions: [
  XMLToSitemapItemStreamOptions,
  XMLToSitemapIndexItemStreamOptions,
] = [
  { maxEntries: 1, addedByCaller: true },
  { maxEntries: 1, addedByCaller: true },
];

export type PublicTypes = [Logger, SaxParserStreamOptions, SitemapItemLoose];
export type InternalTypes = [
  SitemapFileOptions,
  SaxParserStreamConfig,
  CharDataBuffer,
  CharDataHandlers,
];
