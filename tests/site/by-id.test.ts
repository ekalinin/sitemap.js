import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { byId, defineSitemap, type Site } from 'sitemap/site';
import { get, hostname, locs } from './helpers.ts';

/** A table of books, and what was asked of it. */
function books(ids: number[], size?: number) {
  const asked: [number, number][] = [];
  const site = defineSitemap({
    hostname,
    sitemaps: {
      books: byId({
        groups: (each) =>
          [...new Set(ids.map((id) => Math.floor(id / each)))].map((n) => ({
            n,
            lastmod: '2026-12-01',
          })),
        entries: ({ first, last }) => {
          asked.push([first, last]);
          return ids
            .filter((id) => id >= first && id <= last)
            .map((id) => `/b/${id}`);
        },
        ...(size !== undefined && { size }),
      }),
    },
  });
  return { site, asked, ids };
}
const range = (first: number, last: number): number[] =>
  Array.from({ length: last - first + 1 }, (_, i) => first + i);

/** Follows the index, and gets each sitemap from one of the sites in turn. */
async function crawl(...sites: Site[]): Promise<string[]> {
  const pages: string[] = [];
  const index = await get(sites[0], '/sitemap.xml');
  for (const [i, url] of locs(index.text).entries()) {
    const site = sites[(i + 1) % sites.length];
    const { status, text } = await get(site, new URL(url).pathname);
    if (status === 200) pages.push(...locs(text));
  }
  return pages;
}

describe('byId', () => {
  it('lists the groups that have pages, wherever the IDs start', async () => {
    for (const start of [0, 1, 5_000_000, 8_123_456_789_012]) {
      const ids = [start, start + 1, start + 20_000];
      const { site, asked } = books(ids);
      const { text } = await get(site, '/sitemap.xml');
      assert.deepStrictEqual(asked, [], 'the index reads no books');
      assert.strictEqual(locs(text).length, 2);
      assert.strictEqual(text.split('<lastmod>2026-12-01<').length - 1, 2);
      assert.deepStrictEqual(
        await crawl(site),
        ids.map((id) => `${hostname}/b/${id}`)
      );
      const n = Math.floor(start / 5_000);
      assert.deepStrictEqual(asked[0], [n * 5_000, n * 5_000 + 4_999]);
    }
  });

  it('finds every page once with servers whose data differs', async () => {
    const old = books(range(1, 250), 100);
    const now = books(range(1, 333), 100);
    for (const sites of [
      [old.site, now.site],
      [now.site, old.site],
    ]) {
      const pages = await crawl(...sites);
      assert.strictEqual(new Set(pages).size, pages.length);
      const missing = old.ids.filter(
        (id) => !pages.includes(`${hostname}/b/${id}`)
      );
      assert.deepStrictEqual(missing, []);
    }
  });

  it('changes one sitemap for each page that is added or removed', async () => {
    const before = books(range(1, 1000), 100).site;
    for (const ids of [range(1, 1001), range(1, 1000).filter((n) => n !== 5)]) {
      const after = books(ids, 100).site;
      const changed: string[] = [];
      for (const url of locs((await get(after, '/sitemap.xml')).text)) {
        const { pathname } = new URL(url);
        const [a, b] = [
          await get(before, pathname),
          await get(after, pathname),
        ];
        if (a.text !== b.text) changed.push(pathname);
      }
      assert.strictEqual(changed.length, 1, String(changed));
    }
  });

  it('answers a made-up key without a query', async () => {
    const { site, asked } = books(range(1, 10));
    for (const key of [
      '007',
      '00',
      '1e3',
      '-1',
      '-0',
      '0x1',
      'abc',
      '9'.repeat(30),
      // Its last ID isn't a safe integer
      String(Math.ceil(Number.MAX_SAFE_INTEGER / 5_000)),
    ]) {
      const { status } = await get(site, `/sitemap-books.${key}.xml`);
      assert.strictEqual(status, 404, key);
    }
    assert.deepStrictEqual(asked, []);
    assert.strictEqual((await get(site, '/sitemap-books.5.xml')).status, 404);
    assert.deepStrictEqual(asked, [[25_000, 29_999]]);
  });

  it('refuses a group that is not a whole number', async () => {
    for (const n of ['1', 1n, 1.5, -1, NaN, null, Number.MAX_SAFE_INTEGER]) {
      const site = defineSitemap({
        hostname,
        sitemaps: {
          b: byId({ groups: () => [{ n: n as number }], entries: () => [] }),
        },
      });
      await assert.rejects(get(site, '/sitemap.xml'), {
        name: 'TypeError',
        message: /groups\(\) must give n as a whole number/,
      });
    }
  });

  it('checks the size, and passes on maxAge', async () => {
    const options = { groups: () => [], entries: () => ['/'] };
    for (const size of [0, 1.5, 50_001, NaN]) {
      assert.throws(() => byId({ ...options, size }), RangeError);
    }
    const site = defineSitemap({
      hostname,
      sitemaps: { b: byId({ ...options, size: 50_000, maxAge: 60 }) },
    });
    assert.strictEqual(
      (await get(site, '/sitemap-b.0.xml')).headers.get('cache-control'),
      'public, max-age=60'
    );
  });

  it('takes groups and entries that arrive later', async () => {
    const site = defineSitemap({
      hostname,
      sitemaps: {
        b: byId({
          groups: async function* () {
            yield { n: 0, lastmod: new Date(0) };
          },
          entries: async () => new Set(['/a']),
        }),
      },
    });
    assert.deepStrictEqual(await crawl(site), [`${hostname}/a`]);
  });
});
