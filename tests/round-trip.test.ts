import { it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

// The other checks in tests/exhaustive/ take about a minute, so they run only
// in `npm run test:exhaustive`. This one takes seconds, and a change to the
// writer, the parsers, or validation often makes its lists outdated.
it('writes XML that reads back the same, for every input within a bound', () => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(import.meta.dirname, 'exhaustive.mjs'), 'round-trip'],
    { encoding: 'utf8' }
  );
  assert.strictEqual(status, 0, stdout + stderr);
});
