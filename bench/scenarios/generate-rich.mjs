import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { richItems } from '../fixtures.mjs';
import { failOnLog, setupScenario } from '../lib/scenario.mjs';
import { countingSink } from '../lib/sinks.mjs';

const { lib, size } = await setupScenario();

const sink = countingSink();
await pipeline(
  Readable.from(richItems(size)),
  new lib.SitemapStream({ logger: failOnLog }),
  sink
);
assert.equal(sink.counter.count, size, 'URLs in the output');
