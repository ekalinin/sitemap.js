import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import ts from 'typescript';

const lib = join(import.meta.dirname, '..', '..', 'lib');

const dist = join(import.meta.dirname, '..', '..', 'dist', 'lib');

const compileForWeb = (file: string, from = lib): string[] =>
  ts
    .getPreEmitDiagnostics(
      ts.createProgram([join(from, file)], {
        noEmit: true,
        strict: true,
        types: [],
        lib: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
      })
    )
    .map(({ messageText }) =>
      ts.flattenDiagnosticMessageText(messageText, ' ')
    );

describe('the entry points on other runtimes', () => {
  it('compiles without the types of Node.js', () => {
    assert.deepStrictEqual(compileForWeb('xml/index.ts'), []);
    assert.deepStrictEqual(compileForWeb('site/index.ts'), []);
    assert.match(compileForWeb('sitemap-write.ts').join(), /node:/);
  });

  it('has types in sitemap/files that need none of Node.js either', () => {
    assert.deepStrictEqual(compileForWeb('files/index.d.ts', dist), []);
  });
});
