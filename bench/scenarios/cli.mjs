import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { urlItems } from '../fixtures.mjs';
import { waitForExit } from '../lib/child.mjs';
import { setupScenario } from '../lib/scenario.mjs';
import { countingSink } from '../lib/sinks.mjs';

const { cli, size } = await setupScenario({ defaultSize: 50_000 });

function* lines() {
  for (const url of urlItems(size)) yield `${url}\n`;
}

const child = spawn(process.execPath, [cli], {
  stdio: ['pipe', 'pipe', 'inherit'],
});
const sink = countingSink();
await Promise.all([
  pipeline(Readable.from(lines()), child.stdin),
  pipeline(child.stdout, sink),
  waitForExit(child),
]);
assert.equal(sink.counter.count, size, 'URLs in the output');
