#!/usr/bin/env node
import { isCommand } from './lib/cli/commands.js';

const [first, ...args] = process.argv.slice(2);
if (isCommand(first)) {
  const { main } = await import('./lib/cli/main.js');
  await main(first, args);
} else {
  await import('./lib/cli-v10.js');
}
