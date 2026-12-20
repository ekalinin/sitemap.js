import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { urlItems } from '../fixtures.mjs';
import { hashFiles } from '../lib/output-hash.mjs';
import { failOnLog, setupScenario } from '../lib/scenario.mjs';

const { lib, size } = await setupScenario();

const dir = await mkdtemp(join(tmpdir(), 'sitemap-bench-'));
try {
  const { count } = await lib.writeSitemap({
    hostname: 'https://www.example.com',
    entries: urlItems(size),
    dir,
    gzip: true,
    logger: failOnLog,
  });
  assert.equal(count, size, 'URLs written');
  await hashFiles(dir);
} finally {
  await rm(dir, { recursive: true, force: true });
}
