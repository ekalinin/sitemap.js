import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import {
  XMLToSitemapItemStream,
  ObjectStreamToJSON,
  ErrorLevel,
} from 'sitemap';

await pipeline(
  createReadStream('./sitemap.xml'),
  new XMLToSitemapItemStream({
    // Optional: pass a logger of your own.
    // by default it uses built in console.log/warn
    logger: (level, ...message) => console.log(...message),
    // Optional, passing SILENT overrides logger
    level: ErrorLevel.WARN,
  }),
  new ObjectStreamToJSON(),
  // write the library compatible options to disk
  createWriteStream('./sitemapOptions.json')
);

console.log('sitemapOptions.json is complete');
