import express from 'express';
import fs from 'fs';
import { resolve } from 'path';
import { SitemapStream, streamToPromise } from 'sitemap';
// external libs provided as example only
import { parser } from 'stream-json/parser.js';
import { streamArray } from 'stream-json/streamers/stream-array.js';
import map from 'through2-map';
import { createGzip } from 'zlib';

const app = express();
let sitemap;

app.get('/sitemap.xml', function (req, res) {
  res.header('Content-Type', 'application/xml');
  res.header('Content-Encoding', 'gzip');
  if (sitemap) {
    res.send(sitemap);
    return;
  }
  try {
    // this could just as easily be a db response
    const gzippedStream = fs
      .createReadStream(
        resolve(import.meta.dirname, '..', 'tests', 'mocks', 'perf-data.json')
      )
      // stream parse the json - this avoids having to pull the entire file into memory
      .pipe(parser.asStream())
      .pipe(streamArray.asStream())
      .pipe(map.obj((chunk) => chunk.value))
      .pipe(new SitemapStream({ hostname: 'https://example.com/' }))
      .pipe(createGzip());

    // Keeps the result in memory, and responds while it is being generated
    streamToPromise(gzippedStream).then((sm) => (sitemap = sm));
    gzippedStream.pipe(res).on('error', (e) => {
      throw e;
    });
  } catch (e) {
    console.error(e);
    res.status(500).end();
  }
});

app.listen(3000, async () => {
  console.log('pipeline done');
});
