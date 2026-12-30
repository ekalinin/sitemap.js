import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';

const root = resolve(import.meta.dirname!, '..');
/** TypeScript names files with forward slashes, also on Windows. */
const user = resolve(root, 'tests/user.ts').replaceAll('\\', '/');
const options: ts.CompilerOptions = {
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  target: ts.ScriptTarget.ES2023,
  strict: true,
  types: [],
};

const packageJson = JSON.parse(
  readFileSync(resolve(root, 'package.json'), 'utf8')
) as { exports: Record<string, { types?: string }> };
const entryPoints = new Map(
  Object.entries(packageJson.exports).flatMap(([path, { types }]) =>
    types ? [[path.replace(/^\./, 'sitemap'), resolve(root, types)]] : []
  )
);

const program = ts.createProgram([...entryPoints.values()], options);
const checker = program.getTypeChecker();
const exportsOf = (entryPoint: string): ts.Symbol[] => {
  const file = program.getSourceFile(entryPoints.get(entryPoint)!);
  return checker.getExportsOfModule(checker.getSymbolAtLocation(file!)!);
};

/** The names that an editor strikes through in this file. */
function struckThrough(text: string): string[] {
  const host: ts.LanguageServiceHost = {
    getScriptFileNames: () => [user],
    getScriptVersion: () => '1',
    getScriptSnapshot: (path) => {
      const content = path === user ? text : ts.sys.readFile(path);
      return content === undefined
        ? undefined
        : ts.ScriptSnapshot.fromString(content);
    },
    getCurrentDirectory: () => dirname(user),
    getCompilationSettings: () => options,
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    fileExists: (path) => path === user || ts.sys.fileExists(path),
    readFile: ts.sys.readFile,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  };
  const service = ts.createLanguageService(host);
  assert.deepStrictEqual(
    service
      .getSemanticDiagnostics(user)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
    []
  );
  return service
    .getSuggestionDiagnostics(user)
    .filter((diagnostic) => diagnostic.reportsDeprecated)
    .map(({ start, length }) => text.slice(start, start + length));
}
/** An import that TypeScript doesn't mark as unused, because it exports each name again. */
const importOf = (names: string[], from: string): string =>
  `import { ${names.map((name, i) => `type ${name} as n${i}`).join(', ')} } from '${from}';\n` +
  `export type { ${names.map((_, i) => `n${i}`).join(', ')} };\n`;

describe('deprecations', () => {
  const old = exportsOf('sitemap').map(({ name }) => name);

  it('strikes through every v10 name in an editor', () => {
    assert.ok(old.length > 100, String(old.length));
    const struck = struckThrough(importOf(old, 'sitemap')).join('\n');
    const missing = old.filter(
      (name) => !new RegExp(`\\b${name} as`).test(struck)
    );
    assert.deepStrictEqual(missing, []);
  });

  it('strikes through each use too', () => {
    assert.deepStrictEqual(
      struckThrough(
        "import * as sitemap from 'sitemap';\nnew sitemap.SitemapStream();\n"
      ),
      ['SitemapStream']
    );
  });

  it('strikes through nothing in the new entry points', () => {
    for (const entryPoint of entryPoints.keys()) {
      if (entryPoint === 'sitemap') continue;
      const names = exportsOf(entryPoint).map(({ name }) => name);
      assert.ok(names.length > 0, entryPoint);
      assert.deepStrictEqual(struckThrough(importOf(names, entryPoint)), []);
    }
  });

  it('names a replacement that exists, or says that there is none', () => {
    const available = new Map(
      [...entryPoints.keys()].map((entryPoint) => [
        entryPoint,
        exportsOf(entryPoint).map(({ name }) => name),
      ])
    );
    for (const symbol of exportsOf('sitemap')) {
      const tag = symbol
        .getJsDocTags(checker)
        .find(({ name }) => name === 'deprecated');
      const text = ts.displayPartsToString(tag?.text);
      if (text.startsWith('No replacement. ')) continue;
      const [, name, entryPoint] =
        /^Use `(\w+)` from `(sitemap\/\w+)`\. /.exec(`${text} `) ?? [];
      assert.ok(
        available.get(entryPoint)?.includes(name),
        `${symbol.name}: ${text}`
      );
    }
  });

  it('names types that take the same options', () => {
    assert.deepStrictEqual(
      struckThrough(`
import type { renderSitemap } from 'sitemap/xml';
import type { writeSitemap } from 'sitemap/files';
export const render: Parameters<typeof renderSitemap>[0] = { hostname: 'https://example.com', entries: [] };
export const write: Parameters<typeof writeSitemap>[0] = { hostname: 'https://example.com', entries: [], dir: 'public' };
`),
      []
    );
    for (const [type, use] of [
      ['RenderSitemapOptions', 'Parameters<typeof renderSitemap>[0]'],
      ['WriteSitemapOptions', 'Parameters<typeof writeSitemap>[0]'],
    ]) {
      const tag = exportsOf('sitemap')
        .find(({ name }) => name === type)!
        .getJsDocTags(checker)
        .find(({ name }) => name === 'deprecated');
      assert.ok(ts.displayPartsToString(tag?.text).includes(use), type);
    }
  });

  it('gives handlers that Node.js takes with exactOptionalPropertyTypes', () => {
    const file = resolve(root, 'tests/handlers.ts').replaceAll('\\', '/');
    const strict: ts.CompilerOptions = {
      ...options,
      types: ['node'],
      noEmit: true,
      exactOptionalPropertyTypes: true,
    };
    const host = ts.createCompilerHost(strict);
    const { getSourceFile, fileExists } = host;
    host.fileExists = (path) => path === file || fileExists(path);
    host.getSourceFile = (path, version) =>
      path === file
        ? ts.createSourceFile(
            path,
            `
import { createServer } from 'node:http';
import { serveSitemap } from 'sitemap/files';
import { defineSitemap, nodeHandler } from 'sitemap/site';
createServer(serveSitemap({ hostname: 'https://example.com', entries: [] }));
createServer(nodeHandler(defineSitemap({ hostname: 'https://example.com', sitemaps: { pages: ['/'] } })));
`,
            version
          )
        : getSourceFile(path, version);

    assert.deepStrictEqual(
      ts
        .getPreEmitDiagnostics(ts.createProgram([file], strict, host))
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
      []
    );
  });

  it('has every v10 name in the migration guide', () => {
    const guide = readFileSync(resolve(root, 'docs/migrating.md'), 'utf8');
    const missing = old.filter((name) => !guide.includes(`\`${name}\``));
    assert.deepStrictEqual(missing, []);
  });
});
