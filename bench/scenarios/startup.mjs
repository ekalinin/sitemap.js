import assert from 'node:assert/strict';
import { setupScenario } from '../lib/scenario.mjs';

const { lib } = await setupScenario();
assert.equal(typeof lib.SitemapStream, 'function');
