import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { urlItems } from '../fixtures.mjs';
import { hashFiles } from '../lib/output-hash.mjs';
import { failOnLog, setupScenario } from '../lib/scenario.mjs';

const { lib, size } = await setupScenario();

const dir = await mkdtemp(join(tmpdir(), 'sitemap-bench-'));
try {
  process.chdir(dir);
  await lib.simpleSitemapAndIndex({
    hostname: 'https://www.example.com',
    sourceData: Readable.from(urlItems(size)),
    destinationDir: '.',
    logger: failOnLog,
  });
  await hashFiles(dir);
} finally {
  await rm(dir, { recursive: true, force: true });
}
