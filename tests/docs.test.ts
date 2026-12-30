import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';

const root = resolve(import.meta.dirname!, '..');
const pages = [
  'README.md',
  'api.md',
  'docs/api-v10.md',
  'docs/migrating.md',
  'docs/tutorial.md',
  'docs/design/v11/README.md',
  'docs/design/v11/cli.md',
  'docs/design/v11/plan.md',
  'docs/design/v11/scorecard.md',
  'examples/README.md',
].map((page) => resolve(root, page));
const read = (path: string): string =>
  readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const withoutCode = (text: string): string =>
  text.replace(/^```.*?^```$/gms, '');

/** As GitHub makes them from headings. */
const anchorsOf = (path: string): string[] =>
  [...withoutCode(read(path)).matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
    title
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s/g, '-')
  );

describe('docs', () => {
  for (const page of pages) {
    const name = page.slice(root.length + 1);
    it(`${name} has no broken links`, () => {
      const broken: string[] = [];
      for (const [, link] of withoutCode(read(page)).matchAll(
        /\]\(([^)\s]+)\)/g
      )) {
        if (/^https?:/.test(link)) continue;
        const [path, anchor] = link.split('#');
        const target = path ? resolve(dirname(page), path) : page;
        const isThere =
          existsSync(target) &&
          (anchor === undefined || anchorsOf(target).includes(anchor));
        if (!isThere) broken.push(link);
      }
      assert.deepStrictEqual(broken, []);
    });
  }

  it('show code that compiles', () => {
    const blocks = new Map<string, string>();
    for (const page of ['README.md', 'api.md', 'docs/migrating.md']) {
      let count = 0;
      for (const [, language, code] of read(resolve(root, page)).matchAll(
        /^ *```(js|ts)\n(.*?)^ *```$/gms
      )) {
        const name = `${page.replaceAll('/', '-')}-${++count}.${language}`;
        blocks.set(resolve(root, name), code);
      }
    }
    assert.ok(blocks.size > 10, String(blocks.size));
    // The database of an example
    blocks.set(
      resolve(root, 'db.d.ts'),
      `import type { IdGroup } from 'sitemap/site';
export function productGroups(size: number): Promise<IdGroup[]>;
export function products(first: number, last: number): Promise<string[]>;`
    );

    const options: ts.CompilerOptions = {
      module: ts.ModuleKind.NodeNext,
      target: ts.ScriptTarget.ESNext,
      allowJs: true,
      checkJs: true,
      strict: true,
      noEmit: true,
      types: ['node'],
    };
    const host = ts.createCompilerHost(options);
    const { fileExists, readFile, getSourceFile } = host;
    host.fileExists = (path) =>
      blocks.has(resolve(path)) || fileExists.call(host, path);

    host.readFile = (path) =>
      blocks.get(resolve(path)) ?? readFile.call(host, path);

    host.getSourceFile = (path, languageVersion, ...rest) => {
      const code = blocks.get(resolve(path));
      return code === undefined
        ? getSourceFile.call(host, path, languageVersion, ...rest)
        : ts.createSourceFile(path, code, languageVersion);
    };
    const program = ts.createProgram([...blocks.keys()], options, host);
    const problems = ts
      .getPreEmitDiagnostics(program)
      .map(
        ({ file, messageText }) =>
          `${file?.fileName.slice(root.length + 1)}: ${ts.flattenDiagnosticMessageText(messageText, '\n')}`
      );
    assert.deepStrictEqual(problems, []);
  });
});
