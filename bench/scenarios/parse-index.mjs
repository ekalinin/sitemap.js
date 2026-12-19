import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { indexXml } from '../fixtures.mjs';
import { failOnLog, setupScenario } from '../lib/scenario.mjs';
import { objectCounter } from '../lib/sinks.mjs';

const { lib, size } = await setupScenario();

const sink = objectCounter();
await pipeline(
  Readable.from(indexXml(size)),
  new lib.XMLToSitemapIndexStream({ logger: failOnLog, maxEntries: Infinity }),
  sink
);
assert.equal(sink.count, size, 'parsed index entries');
