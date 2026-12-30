// Adds URLs to a set of sitemaps and their index. Of the existing sitemaps, it rewrites only the last one
// From v11.1, sitemap/live does this. Until then, this example uses the functions of v10
//   node add-urls.js <folder> <file with one new URL per line> [URLs per sitemap]
import {
  createReadStream,
  createWriteStream,
  existsSync,
  readdirSync,
} from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { compose, Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  ErrorLevel,
  lineSeparatedURLsToSitemapOptions,
  SitemapAndIndexStream,
  SitemapIndexStream,
  SitemapStream,
  XMLToSitemapIndexStream,
  XMLToSitemapItemStream,
} from 'sitemap';

const hostname = 'https://example.com';
const indexName = 'sitemap-index.xml';
const nameOf = (number) => `sitemap-${number}.xml`;
const urlOf = (number) => new URL(nameOf(number), hostname).href;

const [dir, newUrls] = process.argv.slice(2);
const limit = Number(process.argv[4] ?? 45000);

// ErrorLevel.THROW stops the run for most content that the parser can't read. docs/api-v10.md lists what it drops
const parse = (name, Parser) =>
  compose(
    createReadStream(join(dir, name)),
    new Parser({ level: ErrorLevel.THROW, maxEntries: Infinity })
  ).toArray();

async function readIndex() {
  const files = existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).filter((f) => !f.isDirectory())
    : [];
  const index = existsSync(join(dir, indexName))
    ? await parse(indexName, XMLToSitemapIndexStream)
    : [];
  const names = index.map((_, i) => nameOf(i));
  if (
    index.every(({ url }, i) => url === urlOf(i)) &&
    files.every(
      ({ name }) => !/^sitemap-\d+\.xml$/i.test(name) || names.includes(name)
    )
  ) {
    return index;
  }
  throw new Error(
    `${indexName} must list every sitemap in order, starting with ${urlOf(0)}`
  );
}

async function addUrls() {
  const index = await readIndex();
  let lastEntries = [];
  if (index.length > 0) {
    const entries = await parse(
      nameOf(index.length - 1),
      XMLToSitemapItemStream
    );
    if (entries.length < limit) {
      lastEntries = entries;
      index.pop();
    }
  }

  async function* entries() {
    yield* lastEntries;
    yield* lineSeparatedURLsToSitemapOptions(createReadStream(newUrls));
  }

  await mkdir(dir, { recursive: true });
  const tmpDir = await mkdtemp(join(dir, '.add-urls-'));
  try {
    const written = [];
    const offset = index.length;
    const sms = new SitemapAndIndexStream({
      limit,
      getSitemapStream: (i) => {
        // i starts from 0 on every run
        const name = nameOf(offset + i);
        const url = urlOf(offset + i);
        const sitemap = new SitemapStream({
          hostname,
          level: ErrorLevel.THROW,
        });
        const file = createWriteStream(join(tmpDir, name));
        pipeline(sitemap, file).catch((err) => sms.destroy(err));
        written.push(name);
        index.push({ url, lastmod: new Date().toISOString() });
        return [url, sitemap, file];
      },
    });
    // sms outputs an index of only the sitemaps from this run. The full index is written below
    const discard = new Writable({
      write: (chunk, encoding, callback) => callback(),
    });
    await pipeline(Readable.from(entries()), sms, discard);
    if (written.length === 0) {
      return;
    }

    await pipeline(
      Readable.from(index),
      new SitemapIndexStream({ level: ErrorLevel.THROW }),
      createWriteStream(join(tmpDir, indexName))
    );

    // New sitemaps go first and the index goes last, so the index never lists a missing file
    for (const name of [...written.reverse(), indexName]) {
      await rename(join(tmpDir, name), join(dir, name));
    }
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

addUrls().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
