import { createWriteStream } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { SitemapAndIndexStream, SitemapStream } from 'sitemap';

const sms = new SitemapAndIndexStream({
  limit: 10000, // defaults to 45k
  // SitemapAndIndexStream will call this user provided function every time
  // it needs to create a new sitemap file. You merely need to return a stream
  // for it to write the sitemap urls to and the expected url where that sitemap will be hosted
  getSitemapStream: (i) => {
    const sitemapStream = new SitemapStream({
      hostname: 'https://example.ru/',
    });
    const path = `./sitemap-${i}.xml.gz`;

    const ws = createWriteStream(resolve(path));
    // With pipeline(), a gzip failure also fails ws, which sms waits for
    pipeline(sitemapStream, createGzip(), ws).catch((err) => sms.destroy(err));

    return [
      new URL(path, 'https://example.com/subdir/').toString(),
      sitemapStream,
      ws,
    ];
  },
});

function* sitemapItems() {
  yield {
    url: '/docs',
    links: [
      { lang: 'ru', url: 'https://example.ru/docs' },
      { lang: 'en', url: 'https://example.com/docs' },
    ],
  };
  for (let id = 1; id <= 25_000; id++) {
    yield { url: `/page-${id}/`, changefreq: 'daily' };
  }
}

await pipeline(
  Readable.from(sitemapItems()),
  sms,
  createGzip(),
  createWriteStream(resolve('./sitemap-index.xml.gz'))
);

console.log('Every sitemap and the index are complete');
