import { createReadStream, createWriteStream } from 'fs';
import {
  XMLToSitemapItemStream,
  ObjectStreamToJSON,
  ErrorLevel,
} from 'sitemap';

createReadStream('./sitemap.xml')
  .pipe(
    new XMLToSitemapItemStream({
      // Optional: pass a logger of your own.
      // by default it uses built in console.log/warn
      logger: (level, ...message) => console.log(...message),
      // Optional, passing SILENT overrides logger
      level: ErrorLevel.WARN,
    })
  )
  .pipe(new ObjectStreamToJSON())
  // write the library compatible options to disk
  .pipe(createWriteStream('./sitemapOptions.json'));
