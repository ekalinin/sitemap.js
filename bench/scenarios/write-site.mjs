import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setupScenario } from '../lib/scenario.mjs';

const { dist, size } = await setupScenario();
const load = (folder) =>
  import(pathToFileURL(join(dist, 'lib', folder, 'index.js')).href);
const { writeSite } = await load('files');
const { byId, defineSitemap } = await load('site');

const site = defineSitemap({
  hostname: 'https://www.example.com',
  onIssue: ({ path, message }) => assert.fail(`${path} ${message}`),
  sitemaps: {
    books: byId({
      groups: (each) =>
        Array.from({ length: Math.ceil(size / each) }, (_, n) => ({ n })),
      entries: function* ({ first, last }) {
        for (let id = first; id <= last && id < size; id++) {
          yield { url: `/books/${id}`, lastmod: '2026-12-01T10:00:00Z' };
        }
      },
    }),
  },
});

const dir = await mkdtemp(join(tmpdir(), 'sitemap-bench-'));
try {
  const { count } = await writeSite(site, { dir });
  assert.equal(count, size, 'URLs written to the folder');
} finally {
  await rm(dir, { recursive: true, force: true });
}
