import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { loadHasher } from './output-hash.mjs';

export const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

export async function setupScenario({ defaultSize = 1_000_000 } = {}) {
  const { values } = parseArgs({
    options: {
      lib: { type: 'string', default: REPO_ROOT },
      size: { type: 'string', default: String(defaultSize) },
      hash: { type: 'boolean', default: false },
    },
  });
  const size = Number(values.size);
  if (!Number.isSafeInteger(size) || size < 1) {
    throw new Error('--size must be a positive integer');
  }
  if (values.hash) await loadHasher();
  const dist = resolve(values.lib, 'dist');
  const lib = await import(pathToFileURL(join(dist, 'index.js')).href);
  return { lib, dist, cli: join(dist, 'cli.js'), size };
}

export function failOnLog(_level, ...message) {
  throw new Error(`The library logged: ${message.join(' ')}`);
}
