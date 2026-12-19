import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { CORPUS_SIZE, CORPUS_XML } from '../fixtures.mjs';
import { setupScenario } from '../lib/scenario.mjs';
import { countingSink } from '../lib/sinks.mjs';

const { lib, size } = await setupScenario();

let urls = 0;
for (let read = 0; read < size; read += CORPUS_SIZE) {
  const sink = countingSink();
  await pipeline(
    createReadStream(CORPUS_XML),
    new lib.XMLToSitemapItemStream({ logger: false }),
    new lib.SitemapStream({ logger: false }),
    sink
  );
  urls += sink.counter.count;
}
assert.equal(urls, size, 'URLs in the output');
