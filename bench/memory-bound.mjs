import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/scenario.mjs';

const HEAP_LIMIT_MB = 64;

const { values } = parseArgs({
  options: { lib: { type: 'string', default: REPO_ROOT } },
});

for (const name of [
  'backpressure',
  'generate-urls',
  'split-and-index',
  'write-sitemap',
  'write-files',
  'write-site',
  'parse-xml',
]) {
  const { status, signal } = spawnSync(
    process.execPath,
    [
      `--max-old-space-size=${HEAP_LIMIT_MB}`,
      '--import',
      import.meta.resolve('./lib/buffer-budget.mjs'),
      join(REPO_ROOT, 'bench', 'scenarios', `${name}.mjs`),
      '--lib',
      values.lib,
    ],
    { stdio: 'inherit' }
  );
  if (status === 0) {
    console.log(`ok   ${name}`);
  } else {
    console.log(`FAIL ${name} (${signal ?? `exit code ${status}`})`);
    process.exitCode = 1;
  }
}
