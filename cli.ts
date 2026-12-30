#!/usr/bin/env node
import { helpForAll, isCommand } from './lib/cli/commands.js';
import { readOldFlags } from './lib/cli/old-flags.js';

const [first, ...args] = process.argv.slice(2);
if (isCommand(first)) {
  const { main } = await import('./lib/cli/main.js');
  await main(first, args);
} else {
  const { isHelp, note } = readOldFlags(process.argv.slice(2));
  if (isHelp) {
    process.stdout.write(helpForAll());
  } else {
    if (note) console.error(note);
    await import('./lib/cli-v10.js');
  }
}
