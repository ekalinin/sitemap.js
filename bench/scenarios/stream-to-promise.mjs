import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { urlItems } from '../fixtures.mjs';
import { hashOutput } from '../lib/output-hash.mjs';
import { failOnLog, setupScenario } from '../lib/scenario.mjs';
import { countMatches } from '../lib/sinks.mjs';

const { lib, size } = await setupScenario();

const xml = await lib.streamToPromise(
  Readable.from(urlItems(size)).pipe(
    new lib.SitemapStream({ logger: failOnLog })
  )
);
assert.equal(countMatches(xml, '</url>'), size, 'URLs in the output');
hashOutput(xml);
