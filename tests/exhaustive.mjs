// Runs every script in tests/exhaustive/ that checks the compiled code in
// dist/, at the same time. Each tries every case within a bound, so together
// they take about a minute. To run only some, name them:
//
//   node tests/exhaustive.mjs round-trip
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';

const named = process.argv.slice(2);
const CHECKS = named.length ? named : ['rotation', 'round-trip', 'serving'];

// 2 means that a check found only the problems in its KNOWN_FINDINGS
const PASSED = [0, 2];

const HELP = {
  FAIL: 'The code broke a promise. Reproduce the steps or input in a scratch script with real streams, files, or a real server. If that misbehaves too, fix the code, not the check. If not, the check allows something that Node.js or the library does not: fix the check, and say in a comment what was wrong.',
  MISSED:
    'The check no longer notices a bug that was planted on purpose, so a pass proves less than it claims. Make sure that the variant still changes behavior, then fix the check.',
  STALE:
    'The code that a planted bug edits has changed. Update VARIANTS to break the same step in the new code.',
  FIXED:
    'A known bug is gone. Delete its entry, because it would hide the bug if it came back.',
};

await Promise.all(
  CHECKS.map(async (name) => {
    const script = path.join(import.meta.dirname, 'exhaustive', `${name}.mjs`);
    const child = spawn(process.execPath, [script]);
    let output = '';
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (output += data));
    const [code] = await once(child, 'close');
    const passed = PASSED.includes(code);
    console.log(`${passed ? 'PASS' : 'FAIL'}: ${name} (exit code ${code})`);
    if (!passed) {
      console.log(output);
      for (const [result, help] of Object.entries(HELP)) {
        if (new RegExp(`^${result}:`, 'm').test(output)) {
          console.log(`${result}: ${help}`);
        }
      }
      console.log(`To run only this check: node ${path.relative('', script)}`);
      process.exitCode = 1;
    }
  })
);
