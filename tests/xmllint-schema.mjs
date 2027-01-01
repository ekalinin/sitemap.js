import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { XMLLintUnavailable } from '../dist/lib/errors.js';
import { xmlLint } from '../dist/lib/xmllint.js';

const skipIfMissing = process.argv.includes('--skip-if-missing');
const testsDir = import.meta.dirname;

for (const script of ['alltags.mjs', 'xml/alltags.mjs']) {
  const generated = spawnSync(process.execPath, [resolve(testsDir, script)], {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 64,
  });

  if (generated.status !== 0) {
    process.stderr.write(generated.stderr ?? '');
    process.exit(generated.status ?? 1);
  }

  try {
    await xmlLint(generated.stdout);
    process.stdout.write(`${script}: valid\n`);
  } catch ([error, stderr]) {
    if (error instanceof XMLLintUnavailable && skipIfMissing) {
      process.stdout.write(
        `skipping xml schema validation: ${error.message}\n`
      );
    } else {
      process.stderr.write(`${script}: ${stderr ?? error.message}\n`);
      process.exitCode = 1;
    }
  }
}
