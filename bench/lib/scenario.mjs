import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

export async function setupScenario({ defaultSize = 1_000_000 } = {}) {
  const { values } = parseArgs({
    options: {
      lib: { type: 'string', default: REPO_ROOT },
      size: { type: 'string', default: String(defaultSize) },
      level: { type: 'string', default: 'warn' },
    },
  });
  const size = Number(values.size);
  if (!Number.isSafeInteger(size) || size < 1) {
    throw new Error('--size must be a positive integer');
  }
  if (!['silent', 'warn'].includes(values.level)) {
    throw new Error('--level must be silent or warn');
  }
  const entry = resolve(values.lib, 'dist', 'index.js');
  const lib = await import(pathToFileURL(entry).href);
  return { lib, size, level: values.level };
}
