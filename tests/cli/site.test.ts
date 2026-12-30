import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';

const dist = resolve(import.meta.dirname, '../../dist');
const cli = join(dist, 'cli.js');
const library = pathToFileURL(join(dist, 'lib/site/index.js')).href;
const HEAD = `import { defineSitemap } from '${library}';\n`;
const hostname = 'https://example.com';
const locs = (xml: string): string[] =>
  [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(([, loc]) => loc);

/** Three books in three sitemaps, and one sitemap of fixed pages. */
const SHOP = `${HEAD}
const books: string[] = (process.env.BOOKS ?? 'a,b,c').split(',');
export default defineSitemap({
  hostname: '${hostname}',
  sitemaps: {
    pages: ['/', '/about'],
    books: {
      keys: () => books.map((key) => ({ key })),
      entries: (key: string) => (books.includes(key) ? ['/books/' + key] : undefined),
    },
  },
});
`;
const site = (options: string): string =>
  `${HEAD}export default defineSitemap({ hostname: '${hostname}', ${options} });\n`;

interface Result {
  status: number | null;
  out: string;
  err: string;
}

describe('commands for a site', () => {
  let dir = '';
  let servers: ChildProcess[] = [];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sitemap-site-'));
    // As in a project of its own, where "type" is set
    put('package.json', '{"type":"module"}');
  });

  afterEach(async () => {
    for (const server of servers) {
      if (server.exitCode !== null || server.signalCode !== null) continue;
      server.kill();
      await once(server, 'exit');
    }
    servers = [];
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const put = (name: string, content: string): void =>
    writeFileSync(join(dir, name), content);
  const get = (name: string): string => readFileSync(join(dir, name), 'utf8');
  const envOf = (env: Record<string, string>): NodeJS.ProcessEnv => ({
    ...process.env,
    // Node.js 24.0 to 24.2 say that running TypeScript is experimental
    NODE_NO_WARNINGS: '1',
    ...env,
  });
  const run = (
    args: string[],
    { input = '', BOOKS = 'a,b,c' }: { input?: string; BOOKS?: string } = {}
  ): Result => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [cli, ...args],
      {
        cwd: dir,
        input,
        encoding: 'utf8',
        timeout: 10_000,
        env: envOf({ BOOKS }),
      }
    );
    return { status, out: stdout, err: stderr };
  };
  /** Starts `sitemap serve`, and returns the address that it prints. */
  const start = async (...args: string[]): Promise<string> => {
    const server = spawn(
      process.execPath,
      [cli, 'serve', '--port', '0', ...args],
      { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'], env: envOf({}) }
    );
    servers.push(server);
    const [line] = (await Promise.race([
      once(server.stdout, 'data'),
      once(server, 'exit').then(() => assert.fail('The server stopped')),
    ])) as [Buffer];
    return line.toString().trim();
  };

  describe('build', () => {
    it('writes the site of sitemap.config.ts, and prints the files', () => {
      put('sitemap.config.ts', SHOP);
      const { status, out, err } = run(['build', '-o', 'public']);
      assert.deepStrictEqual([status, err], [0, '']);
      const files = [
        'sitemap-pages.xml',
        'sitemap-books.a.xml',
        'sitemap-books.b.xml',
        'sitemap-books.c.xml',
        'sitemap.xml',
      ];
      assert.strictEqual(
        out,
        files.map((name) => `${join('public', name)}\n`).join('')
      );

      assert.deepStrictEqual(
        readdirSync(join(dir, 'public')).sort(),
        files.toSorted()
      );

      assert.deepStrictEqual(locs(get('public/sitemap-pages.xml')), [
        `${hostname}/`,
        `${hostname}/about`,
      ]);
    });

    it('divides the work, and lists only what the parts wrote', () => {
      put('sitemap.config.ts', SHOP);
      const lists = [1, 2, 3].map((part) => {
        const args = ['build', '-o', 'public', '--part', `${part}/3`];
        // A book that is added while the parts run
        const { status, out, err } = run(args, {
          BOOKS: part === 3 ? 'a,b,c,d,e,f' : 'a,b,c',
        });
        assert.deepStrictEqual([status, err], [0, '']);
        return out;
      });
      assert.ok(!existsSync(join(dir, 'public/sitemap.xml')));
      const written = readdirSync(join(dir, 'public')).sort();
      assert.strictEqual(
        lists.join('').trim().split('\n').length,
        written.length
      );

      const late = { BOOKS: 'a,b,c,d,e,f,late' };
      const finish = ['build', '--finish', '-o', 'public'];
      const { status, out, err } = run(finish, {
        input: lists.toReversed().join(''),
        ...late,
      });
      assert.deepStrictEqual([status, err], [0, '']);
      assert.strictEqual(out, `${join('public', 'sitemap.xml')}\n`);
      const index = get('public/sitemap.xml');
      assert.deepStrictEqual(
        locs(index).sort(),
        written.map((name) => `${hostname}/${name}`)
      );

      // The same from files, one with the line breaks of Windows and one that is empty
      put('one', lists[0].replaceAll('\n', '\r\n'));
      put('others', lists[1] + lists[2]);
      put('none', '');
      assert.strictEqual(
        run([...finish, 'one', 'others', 'none'], late).status,
        0
      );
      assert.strictEqual(get('public/sitemap.xml'), index);
    });

    it('refuses a list that no part printed', () => {
      put('sitemap.config.ts', SHOP);
      for (const [input, message] of [
        [
          'public/sitemap-pages.xml\nDone in 2 s\n',
          /^sitemap: -:2: "Done in 2 s" is not/,
        ],
        ['public/sitemap.xml\n', /-:1: .*is not a sitemap that build --part/],
        ['', /^sitemap: No job wrote a sitemap/],
        ['sitemap-other.xml\n', /The site has no sitemap-other\.xml/],
      ] as const) {
        const { status, out, err } = run(['build', '--finish', '-o', 'p'], {
          input,
        });
        assert.deepStrictEqual([status, out], [1, ''], input);
        assert.match(err, message);
        assert.strictEqual(err.trimEnd().split('\n').length, 1, err);
        assert.ok(!existsSync(join(dir, 'p/sitemap.xml')));
      }
      const { status, err } = run(['build', '--finish', '-o', 'p', 'nope']);
      assert.strictEqual(status, 2);
      assert.match(err, /^sitemap: nope: No such file/);
    });

    it('never lists fewer sitemaps than the parts printed', () => {
      put(
        'sitemap.config.ts',
        SHOP.replace(
          'pages: [',
          "...(process.env.BOOKS === 'a' && { extra: ['/x'] }), pages: ["
        )
      );
      const list = run(['build', '-o', 'p', '--part', '1/1']).out;
      const more = run(['build', '-o', 'p', '--part', '1/1'], {
        BOOKS: 'a',
      }).out;
      const finish = ['build', '--finish', '-o', 'p'];
      assert.strictEqual(run(finish, { input: list }).status, 0);
      const index = get('p/sitemap.xml');
      const isNoFile =
        /^sitemap: -:1: .* is not a sitemap that build --part printed/;
      for (const [input, message] of [
        // An unquoted shell variable, and lists joined without a line break
        [list.replaceAll('\n', ' '), isNoFile],
        [list.replaceAll('\n', ''), isNoFile],
        ['sitemap-pages.xmlsitemap-books.a.xml\n', isNoFile],
        [
          'sitemap-pages.xmlsitemap-pages.xml\n',
          /sitemap-pages\.xmlsitemap-pages\.xml/,
        ],
        // The config has no such sitemap now
        [more, /^sitemap: The site has no sitemap-extra\.xml/],
        [
          'sitemap-pages.xml\nsitemap-books.xml\n',
          /^sitemap: The site has no sitemap-books\.xml/,
        ],
      ] as const) {
        const { status, out, err } = run(finish, { input });
        assert.deepStrictEqual([status, out], [1, ''], input);
        assert.match(err, message);
        assert.strictEqual(get('p/sitemap.xml'), index, input);
      }
    });

    it('names a bad page, and leaves the last build alone', () => {
      put('sitemap.config.ts', SHOP);
      run(['build', '-o', 'public']);
      const before = get('public/sitemap-pages.xml');
      put(
        'bad.config.ts',
        SHOP.replace("'/about'", "'/new', 'mailto:a@b.example'")
      );
      const { status, out, err } = run([
        'build',
        '--config',
        'bad.config.ts',
        '-o',
        'public',
      ]);
      assert.deepStrictEqual([status, out], [1, '']);
      assert.match(err, /^sitemap: .*mailto:a@b\.example.*\n$/);
      assert.strictEqual(get('public/sitemap-pages.xml'), before);
      assert.strictEqual(readdirSync(join(dir, 'public')).length, 5);
    });

    it('keeps the output of the config out of the list', () => {
      put(
        'sitemap.config.ts',
        `import { log } from 'node:console';
console.log('one'); console.table([1]); log('two'); process.stdout.write('three\\n');
${SHOP.replace("'/about'", "'/about', { url: '/x', priority: 7 }")}`
      );
      const { status, out, err } = run(['build', '-o', 'p', '--part', '1/1']);
      assert.strictEqual(status, 0);
      const lines = out.trimEnd().split('\n');
      assert.strictEqual(lines.length, 4);
      for (const line of lines) assert.match(line, /^p.sitemap-.*xml$/);
      for (const text of [/one/, /two/, /three/, /priority/]) {
        assert.match(err, text);
      }
    });

    it('ends, also if the config leaves something open', () => {
      const open = 'setInterval(() => undefined, 1000);\n';
      put('sitemap.config.ts', open + SHOP);
      assert.strictEqual(run(['build', '-o', 'p']).status, 0);
      put('sitemap.config.ts', `${open}export default 1;\n`);
      for (const args of [['build', '-o', 'p'], ['serve']]) {
        assert.strictEqual(run(args).status, 2, args[0]);
      }
    });

    it('stops if the config waits forever', () => {
      const never = 'new Promise(() => {})';
      for (const content of [
        site(`sitemaps: { pages: ['/'], news: () => ${never} }`),
        `await ${never};\n`,
      ]) {
        put('sitemap.config.ts', content);
        const { status, out, err } = run(['build', '-o', 'p']);
        assert.deepStrictEqual([status, out], [2, ''], err);
        assert.match(
          err,
          /^sitemap: sitemap\.config\.ts waits for something that never answers/
        );

        assert.ok(
          !existsSync(join(dir, 'p')) ||
            readdirSync(join(dir, 'p')).length === 0
        );
      }
      assert.strictEqual(run(['serve']).status, 2);
    });

    it('stops at an error that nobody catches', () => {
      for (const failure of [
        "void Promise.reject(new Error('lost'));",
        "setTimeout(() => { throw new Error('lost'); });",
      ]) {
        put(
          'sitemap.config.ts',
          site(
            `sitemaps: { a: ['/'], b: async () => { ${failure} await new Promise((done) => setTimeout(done, 500)); return ['/b']; } }`
          )
        );
        const { status, out, err } = run(['build', '-o', 'p']);
        assert.deepStrictEqual([status, out], [2, ''], err);
        assert.match(err, /^sitemap: Error: lost[\s\S]*sitemap\.config\.ts:2/);
        assert.deepStrictEqual(readdirSync(join(dir, 'p')), []);
      }
    });

    it('names the callback that returns something else than a list', () => {
      const keyed = (keys: string): string =>
        site(
          `sitemaps: { books: { keys: ${keys} as any, entries: () => ['/'] } }`
        );
      for (const [content, message] of [
        [
          keyed('(async () => {})'),
          /^sitemap: keys of the sitemap "books" must return a list/,
        ],
        [
          keyed('(() => ({ rows: [] }))'),
          /^sitemap: keys of the sitemap "books" must return a list/,
        ],
        [
          keyed('(() => [null])'),
          /^sitemap: keys of the sitemap "books" must .*null/,
        ],
        [
          site('sitemaps: { books: (() => ({ rows: [] })) as any }'),
          /^sitemap: The entries of sitemap-books\.xml must be a list/,
        ],
        [
          `${HEAD}export default (defineSitemap as any)();\n`,
          /^sitemap: defineSitemap\(\) needs/,
        ],
      ] as const) {
        put('sitemap.config.ts', content);
        const { status, err } = run(['build', '-o', 'p']);
        assert.strictEqual(status, 2, err);
        assert.match(err, message);
        assert.strictEqual(err.split('\n').length, 2, err);
      }
    });

    it('explains the errors of another copy of this package', () => {
      // As with a global command and a package of the project
      const copy = join(dir, 'node_modules/sitemap');
      cpSync(dist, join(copy, 'dist'), { recursive: true });
      cpSync(join(dist, '../package.json'), join(copy, 'package.json'));
      put(
        'sitemap.config.ts',
        "import { defineSitemap } from 'sitemap/site';\nexport default defineSitemap({ hostname: 'https://example.com', sitemaps: { pages: ['nope'] } });\n"
      );
      const { status, err } = run(['build', '-o', 'p']);
      assert.strictEqual(status, 1);
      assert.match(err, /^sitemap: nope: url must be .*\n$/);
    });

    it('says what is wrong with a config', () => {
      const cases: [
        content: string | undefined,
        message: RegExp,
        isOneLine: boolean,
      ][] = [
        [undefined, /^sitemap: x\.ts: No such file.*use --config$/m, true],
        [
          'export const site = 1;\n',
          /^sitemap: x\.ts must have a site as its default export/,
          true,
        ],
        [
          `${HEAD}export default defineSitemap({ hostname: 'nope', sitemaps: {} });\n`,
          /^sitemap: hostname /,
          true,
        ],
        // An error in the config itself, with the line where it is
        [
          'const a: any = undefined;\na.b;\nexport default a;\n',
          /TypeError: .*[\s\S]*x\.ts:2/,
          false,
        ],
        ['export default (\n', /SyntaxError/, false],
      ];
      for (const [content, message, isOneLine] of cases) {
        if (content !== undefined) put('x.ts', content);
        for (const command of [['build', '-o', 'p'], ['serve']]) {
          const { status, out, err } = run([...command, '-c', 'x.ts']);
          assert.deepStrictEqual([status, out], [2, ''], err);
          assert.match(err, message);
          if (isOneLine) assert.strictEqual(err.split('\n').length, 2, err);
        }
      }
    });

    it('says how to use a config in a package that npm init made', () => {
      put('package.json', '{"type":"commonjs"}');
      for (const content of [SHOP, 'export default 1;\n']) {
        put('sitemap.config.ts', content);
        const { status, err } = run(['build', '-o', 'p']);
        assert.strictEqual(status, 2);
        assert.match(
          err,
          /^sitemap: sitemap\.config\.ts is a module, but .*"module", or .*\.mts.*\n$/
        );
      }
      if (process.platform !== 'win32') {
        symlinkSync(join(dir, 'sitemap.config.ts'), join(dir, 'link.ts'));
        const { err } = run(['build', '-o', 'p', '-c', 'link.ts']);
        assert.match(err, /^sitemap: link\.ts is a module, but/);
      }
      put('x.cts', SHOP);
      const { err } = run(['build', '-o', 'p', '-c', 'x.cts']);
      assert.match(
        err,
        /^sitemap: x\.cts is a module, but \.cts means CommonJS/
      );
      assert.doesNotMatch(err, /package\.json/);
      put('sitemap.config.mts', SHOP);
      const other = run(['build', '-o', 'p', '-c', 'sitemap.config.mts']);
      assert.deepStrictEqual([other.status, other.err], [0, '']);
    });

    it('takes a config that TypeScript compiled to CommonJS', () => {
      put(
        'x.cjs',
        `Object.defineProperty(exports, '__esModule', { value: true });
exports.default = require(${JSON.stringify(join(dist, 'lib/site/index.js'))}).defineSitemap({ hostname: '${hostname}', sitemaps: { a: ['/'] } });\n`
      );
      const { status, err } = run(['build', '-o', 'p', '-c', 'x.cjs']);
      assert.deepStrictEqual([status, err], [0, '']);
    });

    it('shows where an entries function failed, and why', () => {
      put(
        'sitemap.config.ts',
        site(
          "sitemaps: { books: () => { throw new TypeError('fetch failed', { cause: new Error('no route') }); } }"
        )
      );
      const { status, err } = run(['build', '-o', 'p']);
      assert.strictEqual(status, 2);
      assert.match(
        err,
        /fetch failed[\s\S]*sitemap\.config\.ts:2[\s\S]*no route/
      );
    });

    it('says the step that is left, but not after a part', () => {
      put(
        'sitemap.config.ts',
        site(
          "sitemaps: { pages: ['/a'] }, sitemapBase: 'https://cdn.example.com/s/'"
        )
      );
      const line =
        "To finish, add this line to your site's robots.txt: Sitemap: https://cdn.example.com/s/sitemap.xml\n";
      assert.strictEqual(run(['build', '-o', 'p']).err, line);
      const part = run(['build', '-o', 'p', '--part', '1/1']);
      assert.strictEqual(part.err, '');
      const finish = run(['build', '-o', 'p', '--finish'], { input: part.out });
      assert.strictEqual(finish.err, line);
    });
  });

  describe('serve', () => {
    it('serves what build writes', async () => {
      put('sitemap.config.ts', SHOP);
      const address = await start();
      assert.match(address, /^http:\/\/localhost:\d+\/sitemap\.xml$/);
      const files = run(['build', '-o', 'p']).out.trim().split('\n');
      assert.strictEqual(files.length, 5);
      for (const file of files) {
        const name = file.slice('p/'.length);
        const response = await fetch(new URL(name, address));
        assert.strictEqual(response.status, 200, name);
        assert.strictEqual(await response.text(), get(`p/${name}`), name);
      }
      const { status } = await fetch(new URL('/sitemap-books.z.xml', address));
      assert.strictEqual(status, 404);
    });

    it('prints the address of a site in a folder', async () => {
      put(
        'sitemap.config.ts',
        site("sitemaps: { pages: ['/maps/a'] }, sitemapBase: '/maps/'")
      );
      const address = await start();
      assert.match(address, /:\d+\/maps\/sitemap\.xml$/);
      assert.strictEqual((await fetch(address)).status, 200);
    });

    it('says that the port is not allowed', (t) => {
      put('sitemap.config.ts', SHOP);
      const { status, err } = run(['serve', '-p', '1']);
      // Windows and some containers allow it, and then the test stops the server
      if (status === null) {
        t.skip('This computer allows port 1');
        return;
      }
      assert.strictEqual(status, 2);
      assert.match(
        err,
        /^sitemap: Port 1 is not allowed\. For another, use --port\n$/
      );
    });

    it('says that the port is taken', async () => {
      put('sitemap.config.ts', SHOP);
      const other = createServer().listen(0, 'localhost');
      await once(other, 'listening');
      try {
        const port = String((other.address() as AddressInfo).port);
        const server = spawn(process.execPath, [cli, 'serve', '-p', port], {
          cwd: dir,
          env: envOf({}),
        });
        servers.push(server);
        const err = text(server.stderr);
        assert.deepStrictEqual(await once(server, 'exit'), [2, null]);
        assert.strictEqual(
          await err,
          `sitemap: Port ${port} is already in use. For another, use --port\n`
        );
      } finally {
        other.close();
      }
    });
  });
});
