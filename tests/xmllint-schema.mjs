// Validates generated sitemap XML against the bundled XSD schema.
//
// This runs as a Node script rather than a shell one-liner so it works on
// Windows as well as POSIX: the previous `if which xmllint; then ...; fi` form
// is bash syntax and `which` is not a command on Windows, so it failed outright
// on the Windows CI runners.
//
// Pass --skip-if-missing to exit 0 when xmllint is not installed.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { XMLLintUnavailable } from '../dist/lib/errors.js';
import { xmlLint } from '../dist/lib/xmllint.js';

const skipIfMissing = process.argv.includes('--skip-if-missing');
const testsDir = import.meta.dirname;

const generated = spawnSync(
  process.execPath,
  [resolve(testsDir, 'alltags.mjs')],
  {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 64,
  }
);

if (generated.status !== 0) {
  process.stderr.write(generated.stderr ?? '');
  process.exit(generated.status ?? 1);
}

try {
  await xmlLint(generated.stdout);
  process.stdout.write('valid\n');
} catch ([error, stderr]) {
  if (error instanceof XMLLintUnavailable && skipIfMissing) {
    process.stdout.write(`skipping xml schema validation: ${error.message}\n`);
  } else {
    process.stderr.write(`${stderr ?? error.message}\n`);
    process.exitCode = 1;
  }
}
