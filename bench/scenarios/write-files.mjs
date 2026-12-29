import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeSitemap } from 'sitemap/files';
import { urlItems } from '../fixtures.mjs';
import { setupScenario } from '../lib/scenario.mjs';

const { size } = await setupScenario();

const options = {
  hostname: 'https://www.example.com',
  onIssue: ({ path, message }) => assert.fail(`${path} ${message}`),
};

const dir = await mkdtemp(join(tmpdir(), 'sitemap-bench-'));
try {
  const { count } = await writeSitemap({
    ...options,
    entries: urlItems(size),
    dir,
    gzip: true,
  });
  assert.equal(count, size, 'URLs written to the folder');
} finally {
  await rm(dir, { recursive: true, force: true });
}

let isIndexLast = false;
const { count } = await writeSitemap({
  ...options,
  entries: urlItems(size),
  write: async (name, content) => {
    assert.ok(content.length > 0);
    isIndexLast = name === 'sitemap.xml';
  },
});
assert.equal(count, size, 'URLs uploaded');
assert.ok(isIndexLast);
