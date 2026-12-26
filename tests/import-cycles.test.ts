import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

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

describe('lib/', () => {
  it('has no import cycle', () => {
    const imports = new Map(
      readdirSync(lib).map((file) => [
        file,
        [
          ...readFileSync(join(lib, file), 'utf8').matchAll(
            /^(?:import|export|\}) [^;]*?from '\.\/(.+)\.js';/gm
          ),
        ].map(([, name]) => `${name}.ts`),
      ])
    );
    assert.ok(imports.get('validation.ts')?.includes('logger.ts'));
    assert.strictEqual(
      findCycle(imports)?.join(' -> '),
      undefined,
      'Move the shared code to the file that imports the least. Logging helpers go in lib/logger.ts, because validation.ts needs them and utils.ts imports validation.ts.'
    );
  });
});
