import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { urlItems } from '../fixtures.mjs';
import { setupScenario } from '../lib/scenario.mjs';
import { countingSink } from '../lib/sinks.mjs';

const { lib, size } = await setupScenario();

const sink = countingSink();
await pipeline(
  Readable.from(urlItems(size)),
  new lib.SitemapStream({ logger: false }),
  sink
);
assert.equal(sink.counter.count, size, 'URLs in the output');
