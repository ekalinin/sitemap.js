import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';

export const CACHE_FILE = path.join(import.meta.dirname, `~tempFile.tmp`);

/**
 * Whether the `xmllint` binary is available here. Tests that shell out to it
 * skip when it is missing.
 *
 * Probes by running the binary rather than via `which`, which is not a command
 * on Windows and so reported xmllint as missing on every Windows run.
 */
export const hasXMLLint = ((): boolean => {
  try {
    execFileSync('xmllint', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

/**
 * Copy the built package to `root`, so that a test can replace files in its
 * `schema` folder, or delete them with `null`.
 */
export function copyPackage(
  root: string,
  schemas: Record<string, string | null> = {}
): void {
  for (const name of ['dist', 'schema', 'package.json']) {
    fs.cpSync(name, path.join(root, name), { recursive: true });
  }
  fs.symlinkSync(
    path.resolve('node_modules'),
    path.join(root, 'node_modules'),
    'junction'
  );
  for (const [name, content] of Object.entries(schemas)) {
    const file = path.join(root, 'schema', name);
    fs.rmSync(file);
    if (content !== null) {
      fs.writeFileSync(file, content);
    }
  }
}

export function truncateSync(file: string): fs.Stats {
  const tempFile = fs.openSync(file, 'w');
  fs.closeSync(tempFile);
  const stat = fs.statSync(file);
  return stat;
}

export function createCache(): { cacheFile: string; stat: fs.Stats } {
  const stat = truncateSync(CACHE_FILE);
  return {
    cacheFile: CACHE_FILE,
    stat,
  };
}

export function unlinkCache(): void {
  fs.unlinkSync(CACHE_FILE);
}
