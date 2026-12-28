import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const example = path.resolve(
  import.meta.dirname!,
  '../examples/stateless-sitemap.mjs'
);

const IDS_PER_SITEMAP = 10;

const locs = (xml: string): string[] =>
  [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);

describe('stateless-sitemap example', () => {
  const running: ChildProcessWithoutNullStreams[] = [];
  after(() => {
    for (const child of running.splice(0)) child.kill();
  });

  /** Starts the example with the given page ids and returns its base URL. */
  const start = async (ids: number[]): Promise<string> => {
    const child = spawn(process.execPath, [
      example,
      String(IDS_PER_SITEMAP),
      ...ids.map(String),
    ]);
    running.push(child);
    for await (const line of createInterface(child.stdout)) {
      const port = /listening on port (\d+)/.exec(line)?.[1];
      if (port) return `http://127.0.0.1:${port}`;
    }
    throw new Error('the example did not report a port');
  };

  const get = async (base: string, pathname: string) => {
    const response = await fetch(base + pathname);
    return { status: response.status, body: await response.text() };
  };

  it('serves an index of the ranges that have pages, and each range', async () => {
    const base = await start([1, 2, 3, 11, 12]);

    const index = await get(base, '/sitemap.xml');
    assert.strictEqual(index.status, 200);
    assert.deepStrictEqual(locs(index.body), [
      'https://example.com/sitemap-0.xml',
      'https://example.com/sitemap-1.xml',
    ]);

    const first = await get(base, '/sitemap-0.xml');
    assert.deepStrictEqual(locs(first.body), [
      'https://example.com/page-1',
      'https://example.com/page-2',
      'https://example.com/page-3',
    ]);
  });

  it('serves sets that fit together while another instance has newer pages', async () => {
    const [older, newer] = await Promise.all([
      start([1, 2, 3, 11, 12]),
      start([1, 2, 3, 11, 12, 13, 21]),
    ]);

    // a crawl that alternates between the instances still finds each page once
    const index = locs((await get(newer, '/sitemap.xml')).body);
    const crawled: string[] = [];
    for (const [i, url] of index.entries()) {
      const base = i % 2 === 0 ? older : newer;
      const { status, body } = await get(base, new URL(url).pathname);
      if (status === 200) crawled.push(...locs(body));
    }

    for (const page of [
      '/page-1',
      '/page-2',
      '/page-3',
      '/page-11',
      '/page-12',
    ])
      assert.ok(crawled.includes(`https://example.com${page}`), page);
    assert.strictEqual(new Set(crawled).size, crawled.length);
  });

  it('answers 404 for a range without pages and for another path', async () => {
    const base = await start([1, 2, 3, 11, 12]);

    assert.strictEqual((await get(base, '/sitemap-9.xml')).status, 404);
    assert.strictEqual((await get(base, '/sitemap-0.xml.gz')).status, 404);
    assert.strictEqual((await get(base, '/robots.txt')).status, 404);
  });

  describe('lambdaHandler', () => {
    // Imported without arguments, so it has the example's 25,000 default pages
    const invoke = async (rawPath: string, method = 'GET') => {
      const { lambdaHandler } = await import(pathToFileURL(example).href);
      return lambdaHandler({
        version: '2.0',
        routeKey: '$default',
        rawPath,
        rawQueryString: '',
        headers: { host: 'abc.lambda-url.eu-west-1.on.aws' },
        requestContext: { http: { method, path: rawPath } },
        isBase64Encoded: false,
      });
    };
    const headers = {
      'cache-control': 'public, max-age=3600',
      'content-type': 'application/xml; charset=utf-8',
    };

    it('returns the index and a sitemap as text', async () => {
      const { body: index, ...indexRest } = await invoke('/sitemap.xml');
      assert.deepStrictEqual(indexRest, {
        statusCode: 200,
        headers,
        isBase64Encoded: false,
      });

      assert.deepStrictEqual(
        locs(index),
        [0, 1, 2].map((n) => `https://example.com/sitemap-${n}.xml`)
      );

      const { body, ...rest } = await invoke('/sitemap-2.xml');
      assert.deepStrictEqual(rest, indexRest);
      assert.strictEqual(locs(body).length, 5001);
      assert.strictEqual(locs(body)[0], 'https://example.com/page-20000');
    });

    it('answers HEAD without a body, and refuses POST and unknown paths', async () => {
      assert.deepStrictEqual(await invoke('/sitemap.xml', 'HEAD'), {
        statusCode: 200,
        headers,
        body: '',
        isBase64Encoded: false,
      });
      for (const [rawPath, method, statusCode] of [
        ['/sitemap.xml', 'POST', 405],
        ['/robots.txt', 'GET', 404],
      ] as const) {
        assert.deepStrictEqual(await invoke(rawPath, method), {
          statusCode,
          headers: {},
          body: '',
          isBase64Encoded: false,
        });
      }
    });
  });
});
