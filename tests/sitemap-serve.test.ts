import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import {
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
    const get = await serve(
      serveSitemap({
        hostname,
        entries: paths(5),
        limit: 2,
        publicBasePath: '/maps',
      })
    );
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
    // As Express passes it when the handler is mounted on /maps
    assert.strictEqual((await get('/sitemap-2.xml')).status, 200);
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
