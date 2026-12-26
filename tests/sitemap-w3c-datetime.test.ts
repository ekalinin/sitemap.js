import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  ErrorLevel,
  parseSitemap,
  parseSitemapIndex,
  renderSitemap,
  SitemapIndexStream,
  SitemapStream,
  streamToPromise,
} from '../dist/index.js';

const w3cDatetimeValues = [
  '1997',
  '1997-07',
  '1997-07-16',
  '1997-07-16T19:20+01:00',
  '1997-07-16T19:20:30+01:00',
  '1997-07-16T19:20:30.45+01:00',
  '2024-01-15T10:30:00.1Z',
  '2024-01-15T10:30:00.123456+02:00',
];

const urlset = (
  lastmod: string
): string => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://example.com/</loc>
    <lastmod>${lastmod}</lastmod>
  </url>
</urlset>`;

const sitemapIndex = (
  lastmod: string
): string => `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>https://example.com/sitemap.xml</loc>
    <lastmod>${lastmod}</lastmod>
  </sitemap>
</sitemapindex>`;

describe('W3C datetime lastmod parsing', () => {
  it('keeps all W3C datetime forms in a URL sitemap', async () => {
    for (const value of w3cDatetimeValues) {
      const [item] = await parseSitemap(Readable.from([urlset(value)]));
      assert.equal(item.lastmod, value);
    }
  });

  it('keeps all W3C datetime forms in a sitemap index', async () => {
    for (const value of w3cDatetimeValues) {
      const [item] = await parseSitemapIndex(
        Readable.from([sitemapIndex(value)])
      );
      assert.equal(item.lastmod, value);
    }
  });
});

describe('writing sitemap dates', () => {
  const hostname = 'https://example.com';
  const upper = '9999-12-31T23:59:59-08:00';
  const lower = '0000-01-01T00:00:00+01:00';

  for (const [input, expected] of [
    [upper, upper],
    [lower, lower],
    ['2024-12-31T23:59:59-08:00', '2025-01-01T07:59:59.000Z'],
  ]) {
    it(`round-trips lastmod and expires for ${input}`, async () => {
      const stream = new SitemapStream({ hostname });
      stream.end({ url: '/', lastmod: input, expires: input });
      const [item] = await parseSitemap(stream);
      assert.equal(item.lastmod, expected);
      assert.equal(item.expires, expected);
    });

    it(`round-trips index lastmod for ${input}`, async () => {
      const index = new SitemapIndexStream();
      index.end({ url: hostname + '/sitemap.xml', lastmod: input });
      const [item] = await parseSitemapIndex(index);
      assert.equal(item.lastmod, expected);
    });
  }

  it('preserves the original day when UTC would need a signed year', async () => {
    const entries = [{ url: '/', lastmodISO: upper }];
    const xml = await renderSitemap({ hostname, entries });
    const [item] = await parseSitemap(Readable.from([xml]));
    assert.equal(item.lastmod, upper);

    const dateOnly = await renderSitemap({
      hostname,
      entries,
      lastmodDateOnly: true,
    });
    assert.ok(dateOnly.includes('<lastmod>9999-12-31</lastmod>'));
    const index = new SitemapIndexStream({ lastmodDateOnly: true });
    index.end({ url: hostname + '/sitemap.xml', lastmod: upper });
    const [entry] = await parseSitemapIndex(index);
    assert.equal(entry.lastmod, '9999-12-31');
  });

  it('uses the existing invalid-date errors if the input also has a signed year', async () => {
    const date = '+010000-01-01T00:00:00Z';
    await assert.rejects(
      renderSitemap({ hostname, entries: [{ url: '/', lastmod: date }] }),
      /Invalid lastmod "/
    );

    await assert.rejects(
      renderSitemap({ hostname, entries: [{ url: '/', expires: date }] }),
      RangeError
    );
    const index = new SitemapIndexStream({ level: ErrorLevel.THROW });
    index.end({ url: hostname + '/sitemap.xml', lastmod: date });
    await assert.rejects(streamToPromise(index), /Invalid lastmod date/);
  });
});
