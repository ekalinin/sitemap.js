import { createReadStream, createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { XMLToSitemapItemStream, SitemapStream } from 'sitemap';

const filterByPattern = new Transform({
  objectMode: true,
  transform(item, encoding, callback) {
    if (item.url.includes('/blog/')) {
      callback(undefined, item);
    } else {
      // Calling back without an item drops it
      callback();
    }
  },
});

const excludeByPattern = new Transform({
  objectMode: true,
  transform(item, encoding, callback) {
    if (item.url.includes('/admin/') || item.url.includes('/private/')) {
      callback();
    } else {
      callback(undefined, item);
    }
  },
});

const advancedFilter = new Transform({
  objectMode: true,
  transform(item, encoding, callback) {
    const shouldKeep =
      item.url.includes('/blog/') ||
      (item.priority && item.priority >= 0.8) ||
      item.changefreq === 'daily';

    const isDraft = item.url.includes('/draft/');

    if (shouldKeep && !isDraft) {
      callback(undefined, item);
    } else {
      callback();
    }
  },
});

let keptCount = 0;
let droppedCount = 0;

const filterWithStats = new Transform({
  objectMode: true,
  transform(item, encoding, callback) {
    if (item.priority && item.priority >= 0.5) {
      keptCount++;
      callback(undefined, item);
    } else {
      droppedCount++;
      callback();
    }
  },
});

console.log('Filtering sitemap.xml...');

await pipeline(
  createReadStream('./sitemap.xml'),
  new XMLToSitemapItemStream(),
  // An item must pass every filter in the list. Remove the ones you don't need
  filterByPattern,
  excludeByPattern,
  advancedFilter,
  filterWithStats,
  // Convert the filtered items back to a new sitemap XML
  new SitemapStream({ hostname: 'https://example.com' }),
  createWriteStream('./filtered-sitemap.xml')
);

console.log('Filtering complete!');
console.log(`filterWithStats kept ${keptCount} and dropped ${droppedCount}`);
