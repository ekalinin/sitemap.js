import assert from 'node:assert/strict';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, pipeline } from 'node:stream';
import { pipeline as pipelinePromise } from 'node:stream/promises';
import { urlItems } from '../fixtures.mjs';
import { hashFiles } from '../lib/output-hash.mjs';
import { failOnLog, setupScenario } from '../lib/scenario.mjs';
import { countingPassThrough } from '../lib/sinks.mjs';

const { lib, size } = await setupScenario();

const dir = await mkdtemp(join(tmpdir(), 'sitemap-bench-'));
try {
  const files = [];
  const stream = new lib.SitemapAndIndexStream({
    logger: failOnLog,
    getSitemapStream: (i) => {
      const name = `sitemap-${i}.xml`;
      const sitemap = new lib.SitemapStream({ logger: failOnLog });
      const urls = countingPassThrough();
      const file = createWriteStream(join(dir, name));
      pipeline(sitemap, urls, file, (err) => {
        if (err) stream.destroy(err);
      });
      files.push(urls.counter);
      return [`https://www.example.com/${name}`, sitemap, file];
    },
  });
  const index = countingPassThrough('</sitemap>');
  await pipelinePromise(
    Readable.from(urlItems(size)),
    stream,
    index,
    createWriteStream(join(dir, 'sitemap-index.xml'))
  );
  const urls = files.reduce((sum, { count }) => sum + count, 0);
  assert.equal(urls, size, 'URLs in the sitemap files');
  assert.equal(index.counter.count, files.length, 'sitemaps in the index');
  await hashFiles(dir);
} finally {
  await rm(dir, { recursive: true, force: true });
}
