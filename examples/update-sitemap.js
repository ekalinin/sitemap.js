// Slurp in an xml file, update/append to it and write it back out
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compose, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  ErrorLevel,
  LIMITS,
  SitemapStream,
  XMLToSitemapItemStream,
} from 'sitemap';

// Sample data that is a list of all dbUpdates.
// we'll use this to update data as it passes through the stream.
const dbUpdates = {
  'https://roosterteeth.com/episode/let-s-play-2018-minecraft-episode-310': {
    url: 'https://roosterteeth.com/episode/let-s-play-2018-minecraft-episode-310',
    changefreq: 'weekly',
    video: [
      {
        title: '2018:E90 - Minecraft - Episode 310 - Chomping List',
        description:
          "Now that the gang's a bit more settled into Achievement Cove, it's time for a competition. Whoever collects the most unique food items by the end of the episode wins. The winner may even receive a certain golden tower.",
        player_loc:
          'https://roosterteeth.com/embed/let-s-play-2018-minecraft-episode-310',
        thumbnail_loc:
          'https://rtv3-img-roosterteeth.akamaized.net/store/f255cd83-3d69-4ee8-959a-ac01817fa204.jpg/sm/thumblpchompinglistv2.jpg',
        duration: 3070,
        publication_date: '2018-04-27T14:00:00.000Z',
        requires_subscription: true,
      },
    ],
  },
};

const smPath = resolve('./sitemap.xml');

// New entries to append after the existing sitemap entries.
const newEntries = [
  { url: 'http://example.com/foo/bir' },
  { url: 'http://example.com/foo/bar' },
];

// our updater stream
const updateEntries = new Transform({
  objectMode: true,
  transform(chunk, encoding, callback) {
    // single hard-coded item example
    if (
      chunk.url ===
      'https://roosterteeth.com/episode/rouletsplay-2018-goldeneye-source'
    ) {
      callback(undefined, { ...chunk, changefreq: 'daily' });
    } else if (chunk.url in dbUpdates) {
      // replaces entry as it passes through the stream
      callback(undefined, dbUpdates[chunk.url]);
    } else {
      // not somethine we're looking to update
      callback(undefined, chunk);
    }
  },
});

const parser = new XMLToSitemapItemStream({ level: ErrorLevel.THROW });
parser.once('maxEntriesExceeded', (max) => {
  parser.destroy(
    new Error(
      `Existing sitemap has more than ${max} URLs; use SitemapAndIndexStream to split it across multiple sitemaps.`
    )
  );
});

async function* updatedEntries() {
  let count = 0;
  for await (const item of compose(
    createReadStream(smPath),
    parser,
    updateEntries
  )) {
    count++;
    yield item;
  }
  for (const item of newEntries) {
    if (count >= LIMITS.MAX_SITEMAP_ITEM_LIMIT) {
      throw new Error(
        `Existing sitemap and new URLs exceed the ${LIMITS.MAX_SITEMAP_ITEM_LIMIT} URL limit; use SitemapAndIndexStream to split across multiple sitemaps.`
      );
    }
    count++;
    yield item;
  }
}

async function main() {
  const tmpDir = await mkdtemp(join(tmpdir(), 'sitemap-update-'));
  const tmpPath = join(tmpDir, 'sitemap.xml');
  try {
    await pipeline(
      updatedEntries(),
      new SitemapStream(),
      createWriteStream(tmpPath)
    );
    // overwrite original with temp file only after the whole sitemap is written
    await copyFile(tmpPath, smPath);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
