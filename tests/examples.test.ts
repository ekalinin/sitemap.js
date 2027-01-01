import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import ts from 'typescript';

const examples = resolve(import.meta.dirname!, '../examples');
const NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const sitemapOf = (...pages: [url: string, lastmod?: string][]): string =>
  `<urlset xmlns="${NS}">${pages.map(([url, lastmod]) => `<url><loc>${url}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`).join('')}</urlset>`;
const locs = (xml: string): string[] =>
  [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url);

describe('examples', () => {
  let dir = '';
  let child: ChildProcess | undefined;
  let server: Server | undefined;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sitemap-examples-'));
  });

  afterEach(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    server?.close();
    child = undefined;
    server = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  const put = (name: string, content: string): void =>
    writeFileSync(join(dir, name), content);
  const get = (name: string): string => readFileSync(join(dir, name), 'utf8');
  const start = (file: string, args: string[] = []): ChildProcess =>
    (child = spawn(process.execPath, [join(examples, file), ...args], {
      cwd: dir,
      env: { ...process.env, PORT: '0' },
    }));
  const run = async (file: string, ...args: string[]): Promise<string> => {
    const { stdout, stderr } = start(file, args);
    const [out, err, [status]] = await Promise.all([
      text(stdout!),
      text(stderr!),
      once(child!, 'close'),
    ]);
    assert.deepStrictEqual({ status, err }, { status: 0, err: '' });
    return out;
  };

  it('are all in the list', () => {
    const list = readFileSync(join(examples, 'README.md'), 'utf8');
    const names = readdirSync(examples).filter((name) => name !== 'README.md');
    for (const name of names) assert.ok(list.includes(`](${name})`), name);
    for (const [, name] of list.matchAll(/\]\(([^)]+)\)/g)) {
      assert.ok(existsSync(join(examples, name)), name);
    }
  });

  it('render-to-string.js prints every kind of data', async () => {
    const xml = await run('render-to-string.js');
    assert.strictEqual(locs(xml).length, 7);
    for (const tag of ['image:image', 'video:video', 'news:news']) {
      assert.ok(xml.includes(`<${tag}>`), tag);
    }
    assert.strictEqual(xml.split('<xhtml:link ').length - 1, 4);
  });

  it('write-files.js writes the pages of a list', async () => {
    put(
      'urls.txt',
      'https://example.com/a\n/b\t2026-12-01\n{"url":"/c","lastmod":"2026-12-02"}\n'
    );

    assert.strictEqual(
      await run('write-files.js', 'urls.txt', 'public'),
      '3 pages in 1 files\nAdd this line to your robots.txt: Sitemap: https://example.com/sitemap.xml\n'
    );
    const xml = get('public/sitemap.xml');
    assert.strictEqual(locs(xml).length, 3);
    assert.strictEqual(xml.split('<lastmod>').length - 1, 2);
  });

  it('upload-to-storage.js sends the index last', async () => {
    const lines = (await run('upload-to-storage.js')).trimEnd().split('\n');
    assert.deepStrictEqual(
      lines.map((line) => line.replace(/: \d+ bytes of/, '')),
      [
        'sitemap-0.xml application/xml',
        'sitemap-1.xml application/xml',
        'sitemap-2.xml application/xml',
        'sitemap.xml application/xml',
        'Submit https://cdn.example.com/sitemap.xml',
        'Add to https://example.com/robots.txt: Sitemap: https://cdn.example.com/sitemap.xml',
      ]
    );
  });

  it('read-website.js prints the pages behind an index, from one host', async () => {
    server = createServer((req, res) => {
      const origin = `http://${req.headers.host}`;
      res.end(
        req.url === '/sitemap.xml'
          ? `<sitemapindex xmlns="${NS}"><sitemap><loc>${origin}/a.xml</loc></sitemap><sitemap><loc>http://other.example/b.xml</loc></sitemap></sitemapindex>`
          : sitemapOf([`${origin}/x`, '2026-12-01'], [`${origin}/y`])
      );
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    assert.strictEqual(
      await run('read-website.js', `${origin}/sitemap.xml`),
      `${origin}/x\t2026-12-01\n${origin}/y\t\n`
    );
  });

  it('sitemap-to-json.js writes a line for each page', async () => {
    put('in.xml', sitemapOf(['https://example.com/a', '2026-12-01']));
    await run('sitemap-to-json.js', 'in.xml', 'out.jsonl');
    const { url, lastmod } = JSON.parse(get('out.jsonl')) as {
      url: string;
      lastmod: string;
    };
    assert.deepStrictEqual(
      [url, lastmod],
      ['https://example.com/a', '2026-12-01']
    );
  });

  it('filter-sitemap.js keeps the pages that it wants', async () => {
    const site = 'https://example.com';
    put(
      'in.xml',
      sitemapOf(
        [`${site}/blog/new`, '2026-12-01'],
        [`${site}/blog/undated`],
        [`${site}/blog/old`, '2020-01-01'],
        [`${site}/blog/draft/x`],
        [`${site}/shop`]
      )
    );

    assert.strictEqual(
      await run('filter-sitemap.js', 'in.xml', 'out.xml'),
      'Kept 2 and dropped 3\n'
    );

    assert.deepStrictEqual(locs(get('out.xml')), [
      `${site}/blog/new`,
      `${site}/blog/undated`,
    ]);
  });

  it('site serves its sitemaps and its own pages', async () => {
    const { stdout, stderr } = start('site/server.ts');
    stderr!.pipe(process.stderr);
    const [line] = (await once(stdout!, 'data')) as [Buffer];
    const { origin } = new URL(String(line).trim());
    const read = async (path: string): Promise<string> =>
      (await fetch(origin + path)).text();
    assert.strictEqual(await read('/'), 'Welcome\n');
    const names = locs(await read('/sitemap.xml')).map(
      (url) => new URL(url).pathname
    );
    assert.deepStrictEqual(names, [
      '/sitemap-pages.xml',
      '/sitemap-products.0.xml',
      '/sitemap-products.1.xml',
      '/sitemap-products.2.xml',
      '/sitemap-posts.2026-11.xml',
      '/sitemap-posts.2026-12.xml',
    ]);
    const counts = await Promise.all(
      names.map(async (name) => locs(await read(name)).length)
    );
    assert.deepStrictEqual(counts, [2, 4999, 5000, 2001, 1, 1]);
  });

  it('site has no type errors', () => {
    const program = ts.createProgram([join(examples, 'site/server.ts')], {
      module: ts.ModuleKind.NodeNext,
      target: ts.ScriptTarget.ES2024,
      strict: true,
      noEmit: true,
      allowImportingTsExtensions: true,
      erasableSyntaxOnly: true,
      types: ['node'],
    });
    assert.deepStrictEqual(
      ts
        .getPreEmitDiagnostics(program)
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
      []
    );
  });
});
