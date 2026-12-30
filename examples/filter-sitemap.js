// Copies part of a sitemap to a new one
//   node filter-sitemap.js sitemap.xml blog.xml
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { formatSitemap, readSitemap } from 'sitemap/xml';

const [from, to] = process.argv.slice(2);

const isWanted = ({ url, lastmod }) =>
  url.includes('/blog/') &&
  !url.includes('/draft/') &&
  (lastmod === undefined || new Date(lastmod).getFullYear() >= 2026);

let kept = 0;
let dropped = 0;

await pipeline(
  createReadStream(from),
  readSitemap,
  async function* (pages) {
    for await (const page of pages) {
      if (isWanted(page)) {
        kept++;
        yield page;
      } else dropped++;
    }
  },
  formatSitemap,
  createWriteStream(to)
);

console.log(`Kept ${kept} and dropped ${dropped}`);
