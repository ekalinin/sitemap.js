import { parser } from 'stream-json/parser.js';
import { streamArray } from 'stream-json/streamers/stream-array.js';
import fs from 'fs';
import map from 'through2-map';
import { SitemapStream } from 'sitemap';

const pipeline = fs
  .createReadStream('../tests/mocks/perf-data.json')
  .pipe(parser.asStream())
  .pipe(streamArray.asStream())
  .pipe(map.obj((chunk) => chunk.value))
  .pipe(new SitemapStream());

pipeline.on('data', (data) => console.log(data));
