import { describe, it, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import fsPromises, { mkdtemp, readdir, rm } from 'node:fs/promises';
import {
  createServer,
  request,
  type Server,
  type ServerResponse,
} from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { serveSitemap } from 'sitemap/files';
import type { NodeHandler, NodeResponse } from 'sitemap/site';
import { renderSitemap } from 'sitemap/xml';
import { hostname, locs, signalled } from './helpers.ts';

const quiet = { onRefreshError: () => undefined };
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

  async function listen(handler: NodeHandler): Promise<number> {
    // eslint-disable-next-line @typescript-eslint/no-misused-promises -- callers pass the handler directly, and a rejection fails the test
    const server = createServer(handler).listen(0, '127.0.0.1');
    servers.push(server);
    await once(server, 'listening');
    return (server.address() as AddressInfo).port;
  }
  async function serve(
    handler: NodeHandler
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
    assert.match(
      zipped.headers.get('cache-control') ?? '',
      /^public, max-age=(?:3600|359\d)$/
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
      sitemapBase: '/maps',
    });
    const get = await serve(handler);
    const index = await (await get('/maps/sitemap.xml')).text();
    const listed = locs(index);
    assert.deepStrictEqual(listed, [
      'https://example.com/maps/sitemap-0.xml',
      'https://example.com/maps/sitemap-1.xml',
      'https://example.com/maps/sitemap-2.xml',
    ]);
    let urls = 0;
    for (const loc of listed) {
      const res = await get(new URL(loc).pathname);
      assert.strictEqual(res.status, 200);
      urls += (await res.text()).split('<url>').length - 1;
    }
    assert.strictEqual(urls, 5);
    assert.strictEqual((await get('/sitemap.xml')).status, 404);
    assert.strictEqual((await get('/spam/sitemap.xml')).status, 404);
    // As Express passes it when the handler is mounted on /maps
    const mounted = await serve((req, res) => {
      Object.assign(req, { originalUrl: req.url });
      req.url = req.url?.replace('/maps', '');
      return handler(req, res);
    });
    assert.strictEqual((await mounted('/maps/sitemap-2.xml')).status, 200);
  });

  it('answers at the path of a sitemapBase on another host', async () => {
    const get = await serve(
      serveSitemap({
        hostname,
        sitemapBase: 'https://cdn.example.com/maps',
        limit: 1,
        entries: ['/a', '/b'],
      })
    );
    const index = await get('/maps/sitemap.xml');
    assert.strictEqual(index.status, 200);
    assert.deepStrictEqual(locs(await index.text()), [
      'https://cdn.example.com/maps/sitemap-0.xml',
      'https://cdn.example.com/maps/sitemap-1.xml',
    ]);
  });

  it('reports what the entries did to `onIssue`', async () => {
    const heard: (string | undefined)[] = [];
    const get = await serve(
      serveSitemap({
        hostname,
        skipInvalid: true,
        entries: ['/a', 'bad'],
        onIssue: ({ url }) => {
          heard.push(url);
        },
      })
    );
    assert.strictEqual(
      locs(await (await get('/sitemap.xml')).text()).length,
      1
    );
    assert.deepStrictEqual(heard, ['bad']);
  });

  it('keeps the headers that the app set', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    let fail = true;
    const handler = serveSitemap({
      hostname,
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
      const before = await readdir(temp);
      await deleteFiles();

      const all = await Promise.all([get('/sitemap.xml'), get('/sitemap.xml')]);
      for (const res of all) {
        assert.strictEqual(res.status, 200);
        assert.strictEqual(await res.text(), expected);
      }
      // Someone else may have taken the old name
      assert.notDeepStrictEqual(await readdir(temp), before);
    });

    it('starts a run again if they are deleted during it', async (t) => {
      const logged = t.mock.method(console, 'error', () => undefined);
      let reads = 0;
      const get = await serve(
        serveSitemap({
          hostname,
          limit: 1,
          entries: async function* () {
            reads++;
            yield '/a';
            yield '/b';
            if (reads === 1) await deleteFiles();
            yield '/c';
          },
        })
      );
      const { status } = await get('/sitemap.xml');
      assert.deepStrictEqual([status, reads], [200, 2]);
      assert.strictEqual((await get('/sitemap-2.xml')).status, 200);
      assert.strictEqual(logged.mock.callCount(), 0);
    });

    it('goes on if they are deleted before the first entry', async () => {
      const { promise, send } = signalled();
      const get = await serve(
        serveSitemap({
          hostname,
          entries: async () => {
            await deleteFiles();
            send();
            return ['/a'];
          },
        })
      );
      const answered = get('/sitemap.xml');
      await promise;
      assert.strictEqual((await answered).status, 200);
    });

    it('generates them again if a refresh finished in the meantime', async () => {
      let reads = 0;
      const get = await serve(
        serveSitemap({
          hostname,
          maxAge: 0.05,
          entries: () => [`/${++reads}`],
          ...quiet,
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

  it('gives up on a run that takes longer than timeout, then recovers', async (t) => {
    let reads = 0;
    const logged = t.mock.method(console, 'error', () => undefined);
    const get = await serve(
      serveSitemap({
        hostname,
        timeout: 0.1,
        entries: () =>
          ++reads === 1 ? new Promise<string[]>(() => undefined) : ['/a'],
      })
    );
    assert.strictEqual((await get('/sitemap.xml')).status, 500);
    assert.strictEqual(logged.mock.callCount(), 1);
    assert.strictEqual(
      (logged.mock.calls[0].arguments[0] as Error).name,
      'TimeoutError'
    );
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

  it('fails cleanly when the first generation fails, then recovers', async (t) => {
    let fail = true;
    const logged = t.mock.method(console, 'error', () => undefined);
    const entries = function* (): Generator<string> {
      yield '/a';
      if (fail) throw new Error('db lost');
    };
    const handler = serveSitemap({ hostname, entries });
    const get = await serve(handler);
    const res = await get('/sitemap.xml');
    assert.strictEqual(res.status, 500);
    assert.strictEqual(await res.text(), '');
    assert.strictEqual(res.headers.get('cache-control'), null);
    assert.strictEqual(logged.mock.callCount(), 1);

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
    const lost = new Error('db lost');
    const { promise: reported, send } = signalled();
    const errors: unknown[] = [];
    const get = await serve(
      serveSitemap({
        hostname,
        maxAge: 0.05,
        entries: () => {
          reads++;
          if (!state) throw lost;
          return state;
        },
        onRefreshError: (error) => {
          errors.push(error);
          send();
        },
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
    await reported;
    assert.strictEqual(reads, 2);
    assert.strictEqual(errors[0], lost);
    assert.match(await body(), /\/old</);

    state = ['/new'];
    const deadline = Date.now() + 5000;
    while (!/\/new</.test(await body())) {
      assert.ok(Date.now() < deadline, 'the new copy was never served');
      await sleep(10);
    }
  });

  it('reports a failed refresh once, however many requests come in', async () => {
    const errors: unknown[] = [];
    const { promise: isLost, send: lose } = signalled();
    let reads = 0;
    const get = await serve(
      serveSitemap({
        hostname,
        maxAge: 0,
        entries: async () => {
          if (++reads === 1) return ['/a'];
          await isLost;
          throw new Error('db lost');
        },
        onRefreshError: (error) => {
          errors.push(error);
        },
      })
    );
    for (let i = 0; i < 4; i++) await get('/sitemap.xml');
    assert.strictEqual(reads, 2);
    lose();
    while (errors.length === 0) await sleep(1);
    await sleep(5);
    assert.strictEqual(errors.length, 1);
  });

  it('goes on if onRefreshError fails too', async (t) => {
    const logged = t.mock.method(console, 'error', () => undefined);
    let isDown = false;
    const mine = new Error('no network');
    const get = await serve(
      serveSitemap({
        hostname,
        maxAge: 0,
        entries: () => {
          if (isDown) throw new Error('db lost');
          return ['/a'];
        },
        onRefreshError: () => {
          throw mine;
        },
      })
    );
    await get('/sitemap.xml');
    isDown = true;
    assert.strictEqual((await get('/sitemap.xml')).status, 200);
    while (logged.mock.callCount() === 0) await sleep(1);
    assert.strictEqual(logged.mock.calls[0].arguments[0], mine);
    assert.strictEqual((await get('/sitemap.xml')).status, 200);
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
        onRefreshError: () => failed(),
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

  it('logs nothing when the client leaves during generation', async (t) => {
    const logged = t.mock.method(console, 'error', () => undefined);
    let finish: (() => void) | undefined;
    const handler = serveSitemap({
      hostname,
      entries: () =>
        new Promise<string[]>((resolve) => {
          finish = () => resolve(['/a']);
        }),
    });
    let settled: Promise<void> | undefined;
    let closed: Promise<unknown> | undefined;
    const port = await listen((req, res) => {
      closed = once(res as ServerResponse, 'close');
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
    assert.strictEqual(logged.mock.callCount(), 0);
  });

  it('logs nothing when the client leaves early', async (t) => {
    const logged = t.mock.method(console, 'error', () => undefined);
    const entries = Array.from(
      { length: 40_000 },
      () => `/${crypto.randomUUID()}`
    );
    const handler = serveSitemap({ hostname, entries });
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
    assert.strictEqual(logged.mock.callCount(), 0);
  });

  describe('conditional requests', () => {
    const plain = { 'accept-encoding': 'identity' };

    it('has a tag that follows the content', async () => {
      const options = { hostname, entries: paths(5), limit: 2 };
      const [one, two, other] = await Promise.all(
        [options, options, { ...options, entries: paths(6) }].map((each) =>
          serve(serveSitemap(each))
        )
      );
      const tag = async (get: typeof one, name: string): Promise<string> =>
        (await get(name)).headers.get('etag') ?? assert.fail('no ETag');
      const names = ['/sitemap.xml', '/sitemap-0.xml', '/sitemap-2.xml'];
      const tags = await Promise.all(names.map((name) => tag(one, name)));
      assert.strictEqual(new Set(tags).size, 3);
      for (const [i, name] of names.entries()) {
        assert.match(tags[i], /^W\/"[\w-]+"$/);
        assert.strictEqual(await tag(two, name), tags[i]);
        const { headers } = await one(name, { headers: plain });
        assert.strictEqual(headers.get('etag'), tags[i]);
      }
      assert.strictEqual(await tag(other, '/sitemap-0.xml'), tags[1]);
      assert.notStrictEqual(await tag(other, '/sitemap-2.xml'), tags[2]);
    });

    it('answers 304 with the headers of the 200', async () => {
      const get = await serve(
        serveSitemap({ hostname, entries: ['/a'], maxAge: 1e6 })
      );
      const full = await get('/sitemap.xml');
      const tag = full.headers.get('etag')!;
      const seconds = (headers: Headers): number =>
        Number(headers.get('cache-control')?.replace('public, max-age=', ''));
      for (const method of ['GET', 'HEAD']) {
        for (const known of [tag, tag.slice(2), `"x", ${tag}`, '*']) {
          const res = await get('/sitemap.xml', {
            method,
            headers: { ...plain, 'if-none-match': known },
          });
          assert.strictEqual(res.status, 304, known);
          assert.strictEqual(await res.text(), '');
          assert.strictEqual(res.headers.get('etag'), tag);
          assert.strictEqual(res.headers.get('vary'), 'Accept-Encoding');
          assert.ok(Math.abs(seconds(res.headers) - 1e6) < 60);
          assert.strictEqual(res.headers.get('content-encoding'), null);
        }
      }
      const changed = await get('/sitemap.xml', {
        headers: { 'if-none-match': '"x"' },
      });
      assert.strictEqual(changed.status, 200);
      const missing = await get('/sitemap-9.xml', {
        headers: { 'if-none-match': '*' },
      });
      assert.strictEqual(missing.status, 404);
    });

    it('counts down the time that a copy has left', async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
      let count = 5;
      let isDown = false;
      const { promise: failed, send } = signalled();
      const get = await serve(
        serveSitemap({
          hostname,
          limit: 2,
          maxAge: 100,
          entries: () => {
            if (isDown) throw new Error('db lost');
            return paths(count);
          },
          onRefreshError: () => send(),
        })
      );
      const left = async (name = 'sitemap'): Promise<string | null> => {
        const res = await get(`/${name}.xml`);
        await res.text();
        return res.headers.get('cache-control');
      };
      assert.strictEqual(await left(), 'public, max-age=100');
      t.mock.timers.tick(10_500);
      assert.strictEqual(await left(), 'public, max-age=89');
      isDown = true;
      t.mock.timers.tick(100_000);
      assert.strictEqual(await left(), 'public, max-age=0');
      await failed;
      await sleep(0);
      // Expired still, though the next refresh has to wait
      assert.strictEqual(await left(), 'public, max-age=0');

      isDown = false;
      count = 4;
      t.mock.timers.tick(60_000);
      while ((await left()) !== 'public, max-age=100') await sleep(1);
      // Only the previous copy has it
      assert.strictEqual(await left('sitemap-2'), 'public, max-age=0');
      assert.strictEqual(await left('sitemap-1'), 'public, max-age=100');
    });
  });

  it('answers through an object that only has what the type asks for', async () => {
    const handler = serveSitemap({ hostname, entries: ['/a'] });
    const expected = await renderSitemap({ hostname, entries: ['/a'] });
    for (const encoding of ['gzip', 'identity']) {
      const headers = new Map<string, string>();
      let body: string | Uint8Array | undefined;
      const res: NodeResponse = {
        statusCode: 200,
        setHeader: (name, value) => headers.set(name, value),
        end: (content) => {
          body = content;
        },
      };
      await handler(
        {
          method: 'GET',
          url: '/sitemap.xml',
          headers: { 'accept-encoding': encoding },
        },
        res
      );
      assert.ok(body instanceof Uint8Array);
      const xml = encoding === 'gzip' ? gunzipSync(body) : Buffer.from(body);
      assert.strictEqual(String(xml), expected);
      assert.strictEqual(headers.get('Vary'), 'Accept-Encoding');

      body = 'none';
      await handler({ method: 'HEAD', url: '/sitemap.xml', headers: {} }, res);
      assert.strictEqual(body, undefined);
    }
  });

  it('rejects entries that can be read only once', () => {
    assert.throws(
      // @ts-expect-error a generator object can be read only once
      () => serveSitemap({ hostname, entries: paths(1).values() }),
      TypeError
    );
  });

  it('checks the options at once', () => {
    for (const [bad, message] of [
      [{ limit: 0 }, /limit/],
      [{ maxBytes: 0 }, /maxBytes/],
      [{ hostname: 'example.com' }, /hostname/],
      [{ sitemapBase: 'maps' }, /sitemapBase/],
      [{ xslUrl: 'a.xsl' }, /xslUrl/],
    ] as [object, RegExp][]) {
      assert.throws(
        () => serveSitemap({ hostname, entries: [], ...bad }),
        message
      );
    }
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
         import { serveSitemap } from '${new URL('../../dist/lib/files/index.js', import.meta.url).href}';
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
