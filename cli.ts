#!/usr/bin/env node
import { helpForAll, isCommand } from './lib/cli/commands.js';
import { noteFor } from './lib/cli/old-flags.js';

const [first, ...args] = process.argv.slice(2);
if (isCommand(first)) {
  const { main } = await import('./lib/cli/main.js');
  await main(first, args);
} else {
  const old = process.argv.slice(2);
  // After `--`, everything is a file
  const end = old.indexOf('--');
  const options = end < 0 ? old : old.slice(0, end);
  const flags = new Set(options.map((option) => option.replace(/=.*/s, '')));
  if (flags.has('--help') || flags.has('-h')) {
    process.stdout.write(helpForAll());
  } else {
    const note = noteFor(flags);
    if (note) console.error(note);
    await import('./lib/cli-v10.js');
  }
}
