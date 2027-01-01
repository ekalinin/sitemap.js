// Changes pages in a sitemap, adds new ones, and replaces the file
//   node update-sitemap.js sitemap.xml
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { formatSitemap, readSitemap } from 'sitemap/xml';

// Replace these with your own data
const changed = new Map([
  ['https://example.com/prices', { lastmod: '2026-12-01' }],
]);
const added = ['https://example.com/new', 'https://example.com/newer'];

/** Without this, the new file would lack what the reader leaves out of the old one. */
const onIssue = ({ effect, path, message, url }) => {
  if (effect !== 'warning') throw new Error(`${url}: ${path} ${message}`);
};

async function* updated(file) {
  for await (const page of readSitemap(createReadStream(file), { onIssue })) {
    yield { ...page, ...changed.get(page.url) };
  }
  yield* added;
}

const file = await realpath(process.argv[2]);
const folder = await mkdtemp(join(dirname(file), '.update-'));
try {
  const copy = join(folder, 'sitemap.xml');
  // More than 50,000 pages are an error. For those, use writeSitemap() from sitemap/files
  await pipeline(
    formatSitemap(updated(file), { onIssue }),
    createWriteStream(copy)
  );
  // Replaces the original in one step, and only after the whole sitemap is written
  await rename(copy, file);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await rm(folder, { recursive: true, force: true });
}
