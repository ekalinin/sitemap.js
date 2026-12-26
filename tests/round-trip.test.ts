import { it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

it('writes XML that reads back the same, for every input within a bound', () => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(import.meta.dirname, 'exhaustive.mjs'), 'round-trip'],
    { encoding: 'utf8' }
  );
  assert.strictEqual(status, 0, stdout + stderr);
});
