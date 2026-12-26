import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SitemapStream } from 'sitemap';

const items = [
  { url: '/page-1/', changefreq: 'daily', priority: 0.3 },
  '/page-2',
];

await pipeline(
  Readable.from(items),
  new SitemapStream({ hostname: 'http://example.com' }),
  createWriteStream('./sitemap.xml')
);

console.log('sitemap.xml is complete');
