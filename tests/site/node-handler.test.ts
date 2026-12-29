import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { defineSitemap, nodeHandler, type NodeHandler } from 'sitemap/site';
import { get, hostname, locs } from './helpers.ts';

const site = defineSitemap({ hostname, sitemaps: { a: ['/', '/é'] } });

describe('nodeHandler', () => {
  const servers: Server[] = [];
  afterEach(() => {
    for (const server of servers.splice(0)) {
      server.close();
      server.closeAllConnections();
    }
  });
  async function serve(handler: NodeHandler): Promise<number> {
    // eslint-disable-next-line @typescript-eslint/no-misused-promises -- callers pass the handler directly
    const server = createServer(handler).listen(0, '127.0.0.1');
    servers.push(server);
    await once(server, 'listening');
    return (server.address() as AddressInfo).port;
  }
  /** Sends a path as it is, which fetch() doesn't. */
  async function raw(
    port: number,
    path: string,
    method = 'GET'
  ): Promise<number | undefined> {
    const req = request({ port, host: '127.0.0.1', path, method }).end();
    const [res] = await once(req, 'response');
    res.resume();
    return res.statusCode;
  }

  it('answers as the site does', async () => {
    const port = await serve(nodeHandler(site));
    const want = await get(site, '/sitemap-a.xml');
    const url = `http://127.0.0.1:${port}/sitemap-a.xml?x=1`;
    const full = await fetch(url);
    assert.strictEqual(full.status, 200);
    assert.strictEqual(await full.text(), want.text);
    for (const [name, value] of want.headers) {
      assert.strictEqual(full.headers.get(name), value, name);
    }
    assert.strictEqual(
      full.headers.get('content-length'),
      String(Buffer.byteLength(want.text))
    );
    const again = await fetch(url, {
      headers: { 'if-none-match': want.headers.get('etag')! },
    });
    assert.strictEqual(again.status, 304);
    const head = await fetch(url, { method: 'HEAD' });
    assert.deepStrictEqual([head.status, await head.text()], [200, '']);
  });

  it('answers 404, or passes the request on', async () => {
    const alone = await serve(nodeHandler(site));
    const passed: unknown[] = [];
    const chained = await serve((req, res) =>
      nodeHandler(site)(req, res, (error) => {
        passed.push(error);
        res.end();
      })
    );
    const paths = ['/', '/login', '//[', '//sitemap.xml/', '/%', 'http://['];
    for (const path of paths) {
      assert.strictEqual(await raw(alone, path), 404, path);
      assert.strictEqual(await raw(chained, path), 200, path);
    }
    assert.deepStrictEqual(
      passed,
      paths.map(() => undefined)
    );
  });

  it('takes every method', async () => {
    const port = await serve(nodeHandler(site));
    for (const method of ['POST', 'TRACE', 'DELETE']) {
      assert.strictEqual(await raw(port, '/sitemap.xml', method), 405, method);
      assert.strictEqual(await raw(port, '/login', method), 404, method);
    }
  });

  it('works where Express mounts it', async () => {
    const maps = defineSitemap({
      hostname,
      sitemapBase: '/maps',
      sitemaps: { a: ['/'] },
    });
    const port = await serve((req, res) => {
      const { url } = req;
      Object.assign(req, { originalUrl: url, url: url?.replace('/maps', '') });
      return nodeHandler(maps)(req, res);
    });
    const response = await fetch(`http://127.0.0.1:${port}/maps/sitemap.xml`);
    assert.deepStrictEqual(locs(await response.text()), [
      `${hostname}/maps/sitemap-a.xml`,
    ]);
  });

  it('passes on an error, or answers 500', async (t) => {
    const mine = new Error('db lost');
    const broken = nodeHandler(
      defineSitemap({
        hostname,
        sitemaps: {
          a: () => {
            throw mine;
          },
        },
      })
    );
    const logged = t.mock.method(console, 'error', () => undefined);
    assert.strictEqual(await raw(await serve(broken), '/sitemap-a.xml'), 500);
    assert.strictEqual(logged.mock.calls[0].arguments[0], mine);

    let passed: unknown;
    const chained = await serve((req, res) =>
      broken(req, res, (error) => {
        passed = error;
        res.end();
      })
    );
    await raw(chained, '/sitemap-a.xml');
    assert.strictEqual(passed, mine);
    assert.strictEqual(logged.mock.callCount(), 1);
  });

  it('keeps the headers that the app set', async () => {
    const port = await serve((req, res) => {
      res.setHeader('Vary', 'Origin');
      return nodeHandler(site)(req, res);
    });
    const { headers } = await fetch(`http://127.0.0.1:${port}/sitemap.xml`);
    assert.strictEqual(headers.get('vary'), 'Origin');
  });
});
