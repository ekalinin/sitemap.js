import { describe, it, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import fsPromises, { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  ErrorLevel,
  renderSitemap,
  serveSitemap,
  type SitemapHandler,
} from '../dist/index.js';

const hostname = 'https://example.com';
const paths = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => `/p/${i + 1}`);

describe('serveSitemap', () => {
  const servers: Server[] = [];
  afterEach(() => {
    for (const server of servers.splice(0)) {
      server.close();
      server.closeAllConnections();
    }
  });

  async function listen(handler: SitemapHandler): Promise<number> {
    // eslint-disable-next-line @typescript-eslint/no-misused-promises -- callers pass the handler directly, and a rejection fails the test
    const server = createServer(handler).listen(0, '127.0.0.1');
    servers.push(server);
    await once(server, 'listening');
    return (server.address() as AddressInfo).port;
  }
  async function serve(
    handler: SitemapHandler
  ): Promise<(path: string, init?: RequestInit) => Promise<Response>> {
    const port = await listen(handler);
    return (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init);
  }

  it('serves one sitemap, gzipped when the client accepts it', async () => {
    const get = await serve(serveSitemap({ hostname, entries: paths(3) }));
    const expected = await renderSitemap({ hostname, entries: paths(3) });

    const zipped = await get('/sitemap.xml?x=1');
    assert.strictEqual(zipped.status, 200);
    assert.strictEqual(zipped.headers.get('content-encoding'), 'gzip');
    assert.match(zipped.headers.get('content-type') ?? '', /^application\/xml/);
    assert.strictEqual(
      zipped.headers.get('cache-control'),
      'public, max-age=3600'
    );
    assert.strictEqual(await zipped.text(), expected);

    for (const encoding of ['identity', 'gzip;q=0']) {
      const plain = await get('/sitemap.xml', {
        headers: { 'accept-encoding': encoding },
      });
      assert.strictEqual(plain.headers.get('content-encoding'), null);
      assert.strictEqual(await plain.text(), expected);
    }

    const head = await get('/sitemap.xml', { method: 'HEAD' });
    assert.strictEqual(head.status, 200);
    assert.strictEqual(await head.text(), '');
  });

  it('serves an index whose addresses all resolve', async () => {
    const handler = serveSitemap({
      hostname,
      entries: paths(5),
      limit: 2,
      publicBasePath: '/maps',
    });
    const get = await serve(handler);
    const index = await (await get('/maps/sitemap.xml')).text();
    const locs = [...index.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    assert.deepStrictEqual(locs, [
      'https://example.com/maps/sitemap-0.xml',
      'https://example.com/maps/sitemap-1.xml',
      'https://example.com/maps/sitemap-2.xml',
    ]);
    let urls = 0;
    for (const loc of locs) {
      const res = await get(new URL(loc).pathname);
      assert.strictEqual(res.status, 200);
      urls += (await res.text()).split('<url>').length - 1;
    }
    assert.strictEqual(urls, 5);
    assert.strictEqual((await get('/sitemap.xml')).status, 404);
    // As Express passes it when the handler is mounted on /maps
    const mounted = await serve((req, res) => {
      Object.assign(req, { originalUrl: req.url });
      req.url = req.url?.replace('/maps', '');
      return handler(req, res);
    });
    assert.strictEqual((await mounted('/maps/sitemap-2.xml')).status, 200);
  });

  it('ignores sitemapHostname', async () => {
    const options = {
      hostname,
      sitemapHostname: 'https://cdn.example.com',
      limit: 1,
      entries: (): string[] => ['/a', '/b'],
    };
    const locsOf = (xml: string): string[] =>
      [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
    const expected = [
      'https://example.com/sitemap-0.xml',
      'https://example.com/sitemap-1.xml',
    ];

    const get = await serve(serveSitemap(options));
    const index = await get('/sitemap.xml');
    assert.strictEqual(index.status, 200);
    assert.deepStrictEqual(locsOf(await index.text()), expected);

    const invalidOptions = { ...options, sitemapHostname: 'cdn.example.com' };
    const invalid = await serve(serveSitemap(invalidOptions));
    const invalidIndex = await invalid('/sitemap.xml');
    assert.strictEqual(invalidIndex.status, 200);
    assert.deepStrictEqual(locsOf(await invalidIndex.text()), expected);
  });

  it('warns about a served sitemap that has more than 1,000 news entries', async () => {
    const logged: string[] = [];
    const get = await serve(
      serveSitemap({
        hostname,
        publicBasePath: '/maps',
        limit: 1001,
        entries: Array.from({ length: 1002 }, (_, i) => ({
          url: `/n/${i}`,
          news: {
            title: 'Merger talks',
            publication: { name: 'The Example Times', language: 'en' },
            publication_date: '2026-12-25',
          },
        })),
        logger: (level, ...message) =>
          logged.push(`${level}: ${message.join(' ')}`),
      })
    );
    assert.strictEqual((await get('/maps/sitemap.xml')).status, 200);
    assert.strictEqual(logged.length, 1);
    assert.match(
      logged[0],
      /^warn: https:\/\/example\.com\/maps\/sitemap-0\.xml /
    );
  });

  it('keeps the headers that the app set', async () => {
    let fail = true;
    const handler = serveSitemap({
      hostname,
      logger: false,
      entries: () => {
        if (fail) throw new Error('db lost');
        return ['/a'];
      },
    });
    const get = await serve((req, res) => {
      res.setHeader('Content-Security-Policy', "default-src 'self'");
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Vary', 'Origin');
      return handler(req, res);
    });
    const failed = await get('/sitemap.xml');
    assert.strictEqual(failed.status, 500);
    assert.strictEqual(failed.headers.get('cache-control'), 'no-store');
    assert.ok(failed.headers.get('content-security-policy'));

    fail = false;
    const { headers } = await get('/sitemap.xml');
    assert.strictEqual(headers.get('vary'), 'Origin, Accept-Encoding');
  });

  describe('when its temporary files are deleted', () => {
    const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP };
    let temp = '';
    beforeEach(async () => {
      temp = await mkdtemp(join(tmpdir(), 'sitemap-cleaned-'));
      process.env.TMPDIR = process.env.TEMP = temp;
    });

    afterEach(async () => {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await rm(temp, { recursive: true, force: true });
    });
    async function deleteFiles(): Promise<void> {
      const folders = await readdir(temp);
      assert.strictEqual(folders.length, 1);
      await rm(join(temp, folders[0]), { recursive: true });
    }

    it('generates them again', async () => {
      const get = await serve(serveSitemap({ hostname, entries: ['/a'] }));
      const expected = await (await get('/sitemap.xml')).text();
      await deleteFiles();

      const all = await Promise.all([get('/sitemap.xml'), get('/sitemap.xml')]);
      for (const res of all) {
        assert.strictEqual(res.status, 200);
        assert.strictEqual(await res.text(), expected);
      }
    });

    it('starts a run again if they are deleted during it', async () => {
      const logged: unknown[][] = [];
      const answers: (() => void)[] = [];
      const get = await serve(
        serveSitemap({
          hostname,
          entries: () =>
            new Promise<string[]>((resolve) => {
              answers.push(() => resolve(['/a']));
            }),
          logger: (...args) => logged.push(args),
        })
      );
      const answered = get('/sitemap.xml');
      const started = async (): Promise<boolean> => {
        const files = await readdir(temp, { recursive: true });
        return files.some((file) => file.endsWith('.gz'));
      };
      while (!(await started())) await sleep(1);
      await deleteFiles();
      answers[0]();
      while (answers.length < 2) await sleep(1);
      answers[1]();
      assert.strictEqual((await answered).status, 200);
      assert.deepStrictEqual(logged, []);
    });

    it('generates them again if a refresh finished in the meantime', async () => {
      let reads = 0;
      const get = await serve(
        serveSitemap({
          hostname,
          maxAge: 0.05,
          entries: () => [`/${++reads}`],
          logger: false,
        })
      );
      await (await get('/sitemap.xml')).text();
      await sleep(60);

      const { open } = fsPromises;
      let openNow = (): void => undefined;
      const delay = new Promise<void>((resolve) => {
        openNow = resolve;
      });
      try {
        fsPromises.open = async (...args) => {
          fsPromises.open = open;
          syncBuiltinESMExports();
          await delay;
          return open(...args);
        };
        syncBuiltinESMExports();
        const delayed = get('/sitemap.xml');
        const refreshed = async (): Promise<boolean> =>
          /\/2</.test(await (await get('/sitemap.xml')).text());
        while (fsPromises.open !== open) await sleep(1);
        while (!(await refreshed())) await sleep(1);
        await deleteFiles();
        openNow();
        assert.strictEqual((await delayed).status, 200);
      } finally {
        fsPromises.open = open;
        syncBuiltinESMExports();
      }
    });
  });

  it('gives up on a run that takes longer than timeout, then recovers', async () => {
    let reads = 0;
    const logged: unknown[][] = [];
    const get = await serve(
      serveSitemap({
        hostname,
        timeout: 0.1,
        level: ErrorLevel.SILENT,
        logger: (...args) => logged.push(args),
        entries: () =>
          ++reads === 1 ? new Promise<string[]>(() => undefined) : ['/a'],
      })
    );
    assert.strictEqual((await get('/sitemap.xml')).status, 500);
    assert.strictEqual(logged.length, 1);
    assert.strictEqual((logged[0][2] as Error).name, 'TimeoutError');
    assert.strictEqual((await get('/sitemap.xml')).status, 200);
  });

  it('passes other requests on, or answers 404', async () => {
    const handler = serveSitemap({ hostname, entries: paths(1) });
    const alone = await serve(handler);
    const chained = await serve((req, res) =>
      handler(req, res, (err) => res.end(`next ${String(err)}`))
    );
    for (const path of ['/', '/other', '/sitemap-0.xml', '/a/sitemap.xml']) {
      assert.strictEqual((await alone(path)).status, 404, path);
      assert.strictEqual(await (await chained(path)).text(), 'next undefined');
    }
    assert.strictEqual(
      (await alone('/sitemap.xml', { method: 'POST' })).status,
      404
    );
  });

  it('reads the entries once for simultaneous first requests', async () => {
    let reads = 0;
    const get = await serve(
      serveSitemap({
        hostname,
        entries: async () => {
          reads++;
          await sleep(20);
          return paths(2);
        },
      })
    );
    const all = await Promise.all(
      Array.from({ length: 10 }, () => get('/sitemap.xml'))
    );
    assert.ok(all.every((res) => res.status === 200));
    await get('/sitemap.xml');
    assert.strictEqual(reads, 1);
  });

  it('fails cleanly when the first generation fails, then recovers', async () => {
    let fail = true;
    const logged: unknown[][] = [];
    const entries = function* (): Generator<string> {
      yield '/a';
      if (fail) throw new Error('db lost');
    };
    const handler = serveSitemap({
      hostname,
      entries,
      logger: (...args) => logged.push(args),
    });
    const get = await serve(handler);
    const res = await get('/sitemap.xml');
    assert.strictEqual(res.status, 500);
    assert.strictEqual(await res.text(), '');
    assert.strictEqual(res.headers.get('cache-control'), null);
    assert.strictEqual(logged.length, 1);

    const chained = await serve((req, res2) =>
      handler(req, res2, (err) => res2.end((err as Error).message))
    );
    assert.strictEqual(await (await chained('/sitemap.xml')).text(), 'db lost');

    fail = false;
    assert.strictEqual((await get('/sitemap.xml')).status, 200);
  });

  it('refreshes after maxAge, and keeps the last copy if that fails', async () => {
    let state: string[] | undefined = ['/old'];
    let reads = 0;
    let onLog = (): void => undefined;
    const logged = new Promise<void>((resolve) => {
      onLog = resolve;
    });
    const get = await serve(
      serveSitemap({
        hostname,
        maxAge: 0.05,
        entries: () => {
          reads++;
          if (!state) throw new Error('db lost');
          return state;
        },
        logger: () => onLog(),
      })
    );
    const body = async (): Promise<string> => {
      const res = await get('/sitemap.xml');
      assert.strictEqual(res.status, 200);
      return res.text();
    };
    assert.match(await body(), /\/old</);

    state = undefined;
    await sleep(60);
    assert.match(await body(), /\/old</);
    await logged;
    assert.strictEqual(reads, 2);
    assert.match(await body(), /\/old</);

    state = ['/new'];
    const deadline = Date.now() + 5000;
    while (!/\/new</.test(await body())) {
      assert.ok(Date.now() < deadline, 'the new copy was never served');
      await sleep(10);
    }
  });

  it('tries again within a minute of a failed refresh', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    let state: string[] | undefined = ['/old'];
    let onRead = (): void => undefined;
    let failed = (): void => undefined;
    const logged = new Promise<void>((resolve) => {
      failed = resolve;
    });
    const get = await serve(
      serveSitemap({
        hostname,
        maxAge: 24 * 60 * 60,
        entries: () => {
          onRead();
          if (!state) throw new Error('db lost');
          return state;
        },
        logger: () => failed(),
      })
    );
    await get('/sitemap.xml');
    state = undefined;
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    await get('/sitemap.xml');
    await logged;

    state = ['/new'];
    const read = new Promise<void>((resolve) => {
      onRead = resolve;
    });
    await sleep(0);
    t.mock.timers.tick(60 * 1000);
    await get('/sitemap.xml');
    await Promise.race([
      read,
      sleep(1000, undefined, { ref: false }).then(() =>
        assert.fail('the handler did not try again')
      ),
    ]);
  });

  it('accepts a timeout longer than a timer can run', async () => {
    for (const timeout of [2 ** 31 / 1000, 1e9]) {
      const get = await serve(
        serveSitemap({
          hostname,
          timeout,
          logger: false,
          entries: async () => {
            await sleep(20);
            return ['/a'];
          },
        })
      );
      assert.strictEqual((await get('/sitemap.xml')).status, 200);
    }
  });

  it('still serves the sitemaps of the index before a refresh', async () => {
    let count = 5;
    const get = await serve(
      serveSitemap({
        hostname,
        maxAge: 0.05,
        limit: 2,
        entries: () => paths(count),
      })
    );
    await (await get('/sitemap.xml')).text();
    count = 4;
    await sleep(60);
    const deadline = Date.now() + 5000;
    while (/sitemap-2/.test(await (await get('/sitemap.xml')).text())) {
      assert.ok(Date.now() < deadline, 'the new index was never served');
      await sleep(5);
    }
    assert.strictEqual((await get('/sitemap-2.xml')).status, 200);
    assert.strictEqual((await get('/sitemap-3.xml')).status, 404);
  });

  it('logs nothing when the client leaves during generation', async () => {
    const logged: unknown[][] = [];
    let finish: (() => void) | undefined;
    const handler = serveSitemap({
      hostname,
      entries: () =>
        new Promise<string[]>((resolve) => {
          finish = () => resolve(['/a']);
        }),
      logger: (...args) => logged.push(args),
    });
    let settled: Promise<void> | undefined;
    let closed: Promise<unknown> | undefined;
    const port = await listen((req, res) => {
      closed = once(res, 'close');
      return (settled = handler(req, res));
    });
    const req = request({ port, host: '127.0.0.1', path: '/sitemap.xml' });
    req.on('error', () => undefined).end();
    while (!closed) await sleep(1);
    req.destroy();
    await closed;
    while (!finish) await sleep(1);
    finish();
    await settled;
    assert.deepStrictEqual(logged, []);
  });

  it('logs nothing when the client leaves early', async () => {
    const logged: unknown[][] = [];
    const entries = Array.from(
      { length: 40_000 },
      () => `/${crypto.randomUUID()}`
    );
    const handler = serveSitemap({
      hostname,
      entries,
      logger: (...args) => logged.push(args),
    });
    let settled: Promise<void> | undefined;
    const port = await listen((req, res) => (settled = handler(req, res)));
    const req = request({
      port,
      host: '127.0.0.1',
      path: '/sitemap.xml',
    }).end();
    const [res] = await once(req, 'response');
    res.destroy();
    await settled;
    assert.deepStrictEqual(logged, []);
  });

  it('rejects entries that can be read only once', () => {
    assert.throws(
      // @ts-expect-error a generator object can be read only once
      () => serveSitemap({ hostname, entries: paths(1).values() }),
      TypeError
    );

    assert.throws(() => serveSitemap({ hostname, entries: [], limit: 0 }), {
      name: 'InvalidLimitError',
    });
  });

  it('rejects an invalid maxAge or timeout', () => {
    for (const seconds of [NaN, -1, Infinity]) {
      for (const name of ['maxAge', 'timeout']) {
        assert.throws(
          () => serveSitemap({ hostname, entries: [], [name]: seconds }),
          RangeError,
          `${name}: ${seconds}`
        );
      }
    }
  });

  it('deletes its temporary folder when the process exits', () => {
    const { stdout, stderr } = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { createServer } from 'node:http';
         import { readdirSync } from 'node:fs';
         import { tmpdir } from 'node:os';
         import { serveSitemap } from '${new URL('../dist/index.js', import.meta.url).href}';
         const list = () => readdirSync(tmpdir()).filter((n) => n.startsWith('sitemap-'));
         const before = new Set(list());
         const handler = serveSitemap({ hostname: 'https://example.com', entries: ['/'] });
         const server = createServer(handler).listen(0, '127.0.0.1', async () => {
           await (await fetch('http://127.0.0.1:' + server.address().port + '/sitemap.xml')).text();
           console.log(JSON.stringify(list().filter((n) => !before.has(n)).map((n) => tmpdir() + '/' + n)));
           process.exit();
         });`,
      ],
      { encoding: 'utf8', env: { ...process.env, TMPDIR: process.env.TMPDIR } }
    );
    const folders: string[] = JSON.parse(stdout || '[]');
    assert.ok(folders.length > 0, stderr);
    assert.ok(folders.some((folder) => !existsSync(folder)));
  });
});
