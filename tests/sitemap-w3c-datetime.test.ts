import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { parseSitemap } from '../dist/lib/sitemap-parser.js';
import { parseSitemapIndex } from '../dist/lib/sitemap-index-parser.js';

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
