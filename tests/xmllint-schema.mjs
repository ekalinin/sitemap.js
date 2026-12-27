import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { XMLLintUnavailable } from '../dist/lib/errors.js';
import { xmlLint } from '../dist/lib/xmllint.js';

const MAX_ATTEMPTS = 4;
const RETRY_DELAY_MS = 5000;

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

async function validate(xml) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await xmlLint(xml);
    } catch (rejection) {
      const [{ message }] = rejection;
      if (
        attempt === MAX_ATTEMPTS ||
        !message.includes('could not be downloaded')
      ) {
        throw rejection;
      }
      process.stderr.write(`${message} Retrying.\n`);
      await sleep(RETRY_DELAY_MS * attempt);
    }
  }
}

try {
  await validate(generated.stdout);
  process.stdout.write('valid\n');
} catch ([error, stderr]) {
  if (error instanceof XMLLintUnavailable && skipIfMissing) {
    process.stdout.write(`skipping xml schema validation: ${error.message}\n`);
  } else {
    process.stderr.write(`${stderr ?? error.message}\n`);
    process.exitCode = 1;
  }
}
