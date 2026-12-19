import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { waitForExit } from '../lib/child.mjs';
import { REPO_ROOT, setupScenario } from '../lib/scenario.mjs';
import { objectCounter } from '../lib/sinks.mjs';

const { lib, size, level } = await setupScenario();

const writer = spawn(
  process.execPath,
  [join(REPO_ROOT, 'bench', 'write-xml.mjs'), String(size)],
  { stdio: ['ignore', 'pipe', 'inherit'] }
);
const sink = objectCounter();
await Promise.all([
  pipeline(
    writer.stdout,
    new lib.XMLToSitemapItemStream({
      level,
      logger: false,
      maxEntries: Infinity,
    }),
    sink
  ),
  waitForExit(writer),
]);
assert.equal(sink.count, size, 'parsed items');
