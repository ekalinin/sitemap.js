// Turns a sitemap into one JSON object per line. The CLI does the same: sitemap read sitemap.xml
//   node sitemap-to-json.js sitemap.xml sitemap.jsonl
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { readSitemap } from 'sitemap/xml';

const [from, to] = process.argv.slice(2);

await pipeline(
  createReadStream(from), // Gzip works too
  readSitemap,
  async function* (pages) {
    for await (const page of pages) yield `${JSON.stringify(page)}\n`;
  },
  createWriteStream(to)
);
