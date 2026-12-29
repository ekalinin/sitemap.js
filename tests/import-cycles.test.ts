import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, sep } from 'node:path';

const lib = join(import.meta.dirname, '..', 'lib');

function findCycle(imports: Map<string, string[]>): string[] | undefined {
  const done = new Set<string>();
  const visit = (file: string, path: string[]): string[] | undefined => {
    if (path.includes(file)) {
      return [...path.slice(path.indexOf(file)), file];
    }
    if (done.has(file)) {
      return undefined;
    }
    for (const next of imports.get(file) ?? []) {
      const cycle = visit(next, [...path, file]);
      if (cycle) {
        return cycle;
      }
    }
    done.add(file);
    return undefined;
  };
  for (const file of imports.keys()) {
    const cycle = visit(file, []);
    if (cycle) {
      return cycle;
    }
  }
  return undefined;
}

const imports = new Map(
  readdirSync(lib, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => [
      file.replaceAll(sep, '/'),
      [
        ...readFileSync(join(lib, file), 'utf8').matchAll(
          /^(?:import|export|\}) [^;]*?from '(.+)';/gm
        ),
      ].map(([, name]) =>
        name.startsWith('.')
          ? posix
              .join(posix.dirname(file.replaceAll(sep, '/')), name)
              .replace(/\.js$/, '.ts')
          : name
      ),
    ])
);

function reachedFrom(file: string, seen = new Set<string>()): Set<string> {
  for (const next of imports.get(file) ?? []) {
    if (!seen.has(next)) reachedFrom(next, seen.add(next));
  }
  return seen;
}

describe('lib/', () => {
  it('has no import cycle', () => {
    assert.ok(imports.get('validation.ts')?.includes('logger.ts'));
    assert.strictEqual(
      findCycle(imports)?.join(' -> '),
      undefined,
      'Move the shared code to the file that imports the least. Logging helpers go in lib/logger.ts, because validation.ts needs them and utils.ts imports validation.ts.'
    );
  });

  it('keeps sitemap/xml free of Node.js modules and v10 code', () => {
    const allowed = /^(?:xml\/.+|constants\.ts|sax)$/;
    const refused = (file: string): string[] =>
      [...reachedFrom(file)].filter((name) => !allowed.test(name));
    assert.ok(refused('sitemap-write.ts').includes('node:stream'));
    assert.ok(reachedFrom('xml/index.ts').has('constants.ts'));
    assert.deepStrictEqual(refused('xml/index.ts'), []);
  });

  it('keeps sitemap/site free of them too', () => {
    const allowed = /^(?:(?:xml|site)\/.+|constants\.ts|sax)$/;
    assert.deepStrictEqual(
      [...reachedFrom('site/index.ts')].filter((name) => !allowed.test(name)),
      []
    );
  });

  it('keeps v10 code out of sitemap/files, and Node.js modules in two files that load later', () => {
    const allowed = /^(?:(?:xml|files|site)\/.+|constants\.ts|sax)$/;
    assert.deepStrictEqual(
      [...reachedFrom('files/index.ts')].filter((name) => !allowed.test(name)),
      []
    );

    for (const file of ['files/folder.ts', 'files/copies.ts']) {
      assert.deepStrictEqual(
        [...reachedFrom(file)].filter(
          (name) => !allowed.test(name) && !name.startsWith('node:')
        ),
        []
      );
    }
  });
});
