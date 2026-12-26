/* eslint-disable @typescript-eslint/no-unused-vars -- the other filters are alternatives to filterByPattern */
import { createReadStream, createWriteStream } from 'fs';
import { Transform } from 'stream';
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

createReadStream('./sitemap.xml')
  .pipe(new XMLToSitemapItemStream())
  .pipe(filterByPattern) // or: excludeByPattern, advancedFilter, filterWithStats
  // Optional: Convert filtered items back to a new sitemap XML
  .pipe(new SitemapStream({ hostname: 'https://example.com' }))
  .pipe(createWriteStream('./filtered-sitemap.xml'))
  .on('finish', () => {
    console.log('Filtering complete!');
    console.log(`Kept: ${keptCount}, Dropped: ${droppedCount}`);
  })
  .on('error', (e) => console.error('Error:', e));
