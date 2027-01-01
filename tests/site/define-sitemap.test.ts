import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  defineSitemap,
  type KeyedSitemap,
  type Part,
  type SiteOptions,
} from 'sitemap/site';
import {
  readIndex,
  renderSitemap,
  type Entries,
  type Issue,
} from 'sitemap/xml';
import { all, get, hostname, locs } from './helpers.ts';

const quiet = { onIssue: () => undefined };
const define = (
  sitemaps: SiteOptions['sitemaps'],
  options: Partial<SiteOptions> = {}
): ReturnType<typeof defineSitemap> =>
  defineSitemap({ hostname, sitemaps, ...options });

describe('defineSitemap', () => {
  it('answers with an index and the sitemaps it lists', async () => {
    const months = new Map([
      ['2026-11', ['/post/1', '/post/2']],
      ['2026-12', ['/post/3']],
    ]);
    const site = define({
      pages: ['/', '/about'],
      news: { entries: async () => new Set(['/news/1']) },
      posts: {
        keys: () => [
          { key: '2026-11', lastmod: '2026-11-30' },
          { key: '2026-12' },
        ],
        entries: (key) => months.get(key),
      },
    });
    const index = await get(site, '/sitemap.xml');
    assert.strictEqual(index.status, 200);
    assert.strictEqual(
      index.headers.get('content-type'),
      'application/xml; charset=utf-8'
    );

    assert.deepStrictEqual(await all(readIndex(index.text)), [
      { url: `${hostname}/sitemap-pages.xml` },
      { url: `${hostname}/sitemap-news.xml` },
      { url: `${hostname}/sitemap-posts.2026-11.xml`, lastmod: '2026-11-30' },
      { url: `${hostname}/sitemap-posts.2026-12.xml` },
    ]);
    const pages: string[] = [];
    for (const url of locs(index.text)) {
      const { status, text } = await get(site, new URL(url).pathname);
      assert.strictEqual(status, 200);
      pages.push(...locs(text));
    }
    assert.deepStrictEqual(
      pages,
      ['/', '/about', '/news/1', '/post/1', '/post/2', '/post/3'].map(
        (path) => hostname + path
      )
    );

    assert.strictEqual(
      (await get(site, '/sitemap-pages.xml')).text,
      await renderSitemap({ hostname, entries: ['/', '/about'] })
    );
  });

  it('reads only what a request needs', async () => {
    const asked: string[] = [];
    const group = (name: string): KeyedSitemap => ({
      keys: () => {
        asked.push(`${name} keys`);
        return [{ key: 'a' }, { key: 'b' }];
      },
      entries: (key) => {
        asked.push(`${name} ${key}`);
        return [`/${name}/${key}`];
      },
    });
    const site = define({
      one: group('one'),
      two: group('two'),
      list: () => {
        asked.push('list');
        return ['/'];
      },
    });
    const during = async (path: string): Promise<string[]> => {
      asked.length = 0;
      await get(site, path);
      return [...asked];
    };
    assert.deepStrictEqual(await during('/sitemap.xml'), [
      'one keys',
      'two keys',
    ]);
    assert.deepStrictEqual(await during('/sitemap-two.b.xml'), ['two b']);
    assert.deepStrictEqual(await during('/sitemap-list.xml'), ['list']);
    assert.deepStrictEqual(await during('/other.xml'), []);
  });

  it('answers 404 for anything else', async () => {
    const asked: string[] = [];
    const site = define({
      list: ['/'],
      keyed: {
        keys: () => [{ key: 'a' }],
        entries: (key) => {
          asked.push(key);
          if (key === 'empty') return [];
          if (key === 'later') return (async function* () {})();
          return key === 'a' ? ['/a'] : undefined;
        },
      },
    });
    for (const path of [
      '/',
      '/sitemap',
      '/sitemap-.xml',
      '/sitemap-list',
      '/sitemap-list.xml.gz',
      '/sitemap-list.a.xml',
      '/sitemap-keyed.xml',
      '/sitemap-keyed..xml',
      '/sitemap-keyed.a.b.xml',
      '/sitemap-keyed.%61.xml',
      `/sitemap-keyed.${'a'.repeat(101)}.xml`,
      '/sitemap-keyed.a;DROP.xml',
      '/sitemap-other.xml',
      '/sitemap-constructor.xml',
      '/sitemap-__proto__.xml',
      '/a/sitemap.xml',
    ]) {
      const { status, text } = await get(site, path);
      assert.deepStrictEqual([status, text], [404, ''], path);
    }
    assert.deepStrictEqual(asked, []);
    for (const key of ['unknown', 'empty', 'later']) {
      const { status, headers } = await get(site, `/sitemap-keyed.${key}.xml`);
      assert.strictEqual(status, 404);
      assert.strictEqual(headers.get('cache-control'), null);
    }
    assert.deepStrictEqual(asked, ['unknown', 'empty', 'later']);
    assert.strictEqual((await get(site, '/sitemap-keyed.a.xml')).status, 200);
  });

  it('has a sitemap without pages if it is not one of a group', async () => {
    const { status, text } = await get(define({ a: [] }), '/sitemap-a.xml');
    assert.strictEqual(status, 200);
    assert.strictEqual(text, await renderSitemap({ hostname, entries: [] }));
  });

  it('answers HEAD without a body, and refuses other methods', async () => {
    const site = define({ a: ['/'] });
    for (const path of ['/sitemap.xml', '/sitemap-a.xml?x=1']) {
      const full = await get(site, path);
      const head = await get(site, path, { method: 'HEAD' });
      assert.deepStrictEqual([head.status, head.text], [200, '']);
      assert.deepStrictEqual([...head.headers], [...full.headers]);
      const post = await get(site, path, { method: 'POST' });
      assert.strictEqual(post.status, 405);
      assert.strictEqual(post.headers.get('allow'), 'GET, HEAD');
    }
    // It may be the address of something else
    assert.strictEqual(
      (await get(site, '/login', { method: 'POST' })).status,
      404
    );
  });

  describe('conditional requests', () => {
    const tagOf = async (
      site: ReturnType<typeof define>,
      path: string
    ): Promise<string> =>
      (await get(site, path)).headers.get('etag') ?? assert.fail('no ETag');
    const status = async (
      site: ReturnType<typeof define>,
      path: string,
      tag: string
    ): Promise<number> =>
      (await get(site, path, { headers: { 'if-none-match': tag } })).status;

    it('has a tag that follows the content', async () => {
      let pages = ['/a'];
      const site = define({ list: () => pages });
      const other = define({ list: ['/a'] });
      const path = '/sitemap-list.xml';
      const tag = await tagOf(site, path);
      assert.match(tag, /^W\/"[\w-]+"$/);
      assert.strictEqual(await tagOf(other, path), tag);
      assert.notStrictEqual(await tagOf(site, '/sitemap.xml'), tag);

      for (const same of [
        tag,
        tag.slice(2),
        `"x", ${tag}`,
        `"a,b",${tag} , "y"`,
        '*',
      ]) {
        assert.strictEqual(await status(site, path, same), 304, same);
      }
      for (const no of ['"x"', tag.slice(3, -1), `"x${tag.slice(3)}`, '""']) {
        assert.strictEqual(await status(site, path, no), 200, no);
      }
      pages = ['/a', '/b'];
      assert.strictEqual(await status(site, path, tag), 200);
      const index = await tagOf(site, '/sitemap.xml');
      assert.strictEqual(await status(site, '/sitemap.xml', index), 304);
    });

    it('sends the caching headers with a 304, and no body', async () => {
      const site = define({ a: ['/'] }, { maxAge: 60 });
      const full = await get(site, '/sitemap-a.xml');
      const etag = full.headers.get('etag')!;
      for (const method of ['GET', 'HEAD']) {
        const { status, headers, text } = await get(site, '/sitemap-a.xml', {
          method,
          headers: { 'if-none-match': etag },
        });
        assert.deepStrictEqual([status, text], [304, '']);
        assert.deepStrictEqual(Object.fromEntries(headers), {
          etag,
          'cache-control': 'public, max-age=60',
        });
      }
    });

    it('gives no 304 for a key that does not exist', async () => {
      const site = define({
        k: {
          keys: () => [{ key: 'a' }],
          entries: (key) => (key === 'a' ? ['/a'] : undefined),
          version: () => '1',
        },
      });
      const ask = (key: string, tag: string): Promise<Response> =>
        site.fetch(
          new Request(`${hostname}/sitemap-k.${key}.xml`, {
            headers: { 'If-None-Match': tag },
          })
        );
      const tag = await tagOf(site, '/sitemap-k.a.xml');
      assert.strictEqual((await ask('a', tag)).status, 304);
      assert.strictEqual((await ask('unknown', tag)).status, 404);
    });

    it('reads no entries for a 304 with `version`', async () => {
      let version: string | undefined = '"é" 1';
      const reads: string[] = [];
      const keyed = {
        keys: () => {
          reads.push('keys');
          return [{ key: 'a' }];
        },
        entries: (key: string) => {
          reads.push(key);
          return key === 'a' ? ['/a'] : undefined;
        },
        version: () => version,
      };
      const site = define({ k: keyed });
      const path = '/sitemap-k.a.xml';
      const tag = await tagOf(site, path);
      assert.deepStrictEqual(reads.splice(0), ['a']);
      assert.strictEqual(await status(site, path, tag), 304);
      assert.deepStrictEqual(reads.splice(0), []);

      version = '2';
      assert.strictEqual(await status(site, path, tag), 200);
      assert.notStrictEqual(await tagOf(site, path), tag);
      assert.deepStrictEqual(reads.splice(0), ['a', 'a']);

      // The same data with other options is another document
      const styled = define({ k: keyed }, { xslUrl: '/a.xsl' });
      const plain = await tagOf(site, path);
      assert.strictEqual(await status(styled, path, plain), 200);
      // Only entries tell if a key exists
      assert.strictEqual(await status(site, '/sitemap-k.b.xml', '*'), 404);

      version = undefined;
      const content = await tagOf(site, path);
      assert.strictEqual(
        content,
        await tagOf(define({ k: { ...keyed, version: () => undefined } }), path)
      );
    });

    it('counts one group of reads for each request', async () => {
      const reads = { keys: 0, version: 0, entries: 0 };
      const site = define({
        k: {
          keys: () => {
            reads.keys++;
            return [{ key: 'a' }];
          },
          version: () => {
            reads.version++;
            return '1';
          },
          entries: () => {
            reads.entries++;
            return ['/a'];
          },
        },
      });
      const tag = await tagOf(site, '/sitemap-k.a.xml');
      assert.deepStrictEqual(reads, { keys: 0, version: 1, entries: 1 });
      await status(site, '/sitemap-k.a.xml', tag);
      assert.deepStrictEqual(reads, { keys: 0, version: 2, entries: 1 });
    });

    it('has a tag that depends on all of the content', async () => {
      const xml = await renderSitemap({ hostname, entries: ['/a'] });
      const hash = createHash('sha256').update(xml).digest('hex');
      const tag = await tagOf(define({ a: ['/a'] }), '/sitemap-a.xml');
      assert.ok(tag.length >= 32 && hash.startsWith(tag.slice(3, -1)));
    });
  });

  it('has a cache time for the site, and for one sitemap', async () => {
    const cache = async (
      site: ReturnType<typeof define>,
      path: string
    ): Promise<string | null> =>
      (await get(site, path)).headers.get('cache-control');
    const sitemaps = {
      pages: ['/'],
      news: { entries: ['/n'], maxAge: 300 },
      live: { keys: () => [{ key: 'a' }], entries: () => ['/l'], maxAge: 0 },
    };
    const site = define(sitemaps);
    assert.strictEqual(
      await cache(site, '/sitemap-pages.xml'),
      'public, max-age=3600'
    );

    assert.strictEqual(
      await cache(site, '/sitemap-news.xml'),
      'public, max-age=300'
    );

    assert.strictEqual(
      await cache(site, '/sitemap-live.a.xml'),
      'public, max-age=0'
    );

    assert.strictEqual(
      await cache(define(sitemaps, { maxAge: 10.9 }), '/sitemap.xml'),
      'public, max-age=10'
    );
    for (const maxAge of [-1, NaN, Infinity]) {
      assert.throws(() => define({}, { maxAge }), RangeError);
      assert.throws(
        () => define({ a: { entries: [], maxAge } }),
        /maxAge of "a"/
      );
    }
  });

  it('fails for a bad or repeated key', async () => {
    for (const [keys, message] of [
      [['a b'], /"k".*"a b"/],
      [[''], /""/],
      [['é'], /"é"/],
      [['a.b'], /"a\.b"/],
      [['a'.repeat(101)], /aaa/],
      [[2026], /2026/],
      [['a', 'b', 'a'], /"k" has the key "a" twice/],
    ] as [unknown[], RegExp][]) {
      const site = define({
        k: {
          keys: () => keys.map((key) => ({ key: key as string })),
          entries: () => ['/'],
        },
      });
      await assert.rejects(get(site, '/sitemap.xml'), {
        name: 'TypeError',
        message,
      });
      await assert.rejects(all(site.sitemaps()), message);
    }
  });

  it('fails past a limit, and names the sitemap', async () => {
    const many = function* (): Generator<string> {
      for (let i = 0; i <= 50_000; i++) yield `/${i}`;
    };
    const site = define({
      k: { keys: () => [{ key: 'a' }], entries: () => many() },
    });
    await assert.rejects(get(site, '/sitemap-k.a.xml'), {
      name: 'RangeError',
      message: /^sitemap-k\.a\.xml holds 50000 entries/,
    });
    const two = await renderSitemap({ hostname, entries: ['/1', '/2'] });
    const maxBytes = two.length - 1;
    const small = define({ a: ['/1', '/2'] }, { maxBytes });
    await assert.rejects(get(small, '/sitemap-a.xml'), {
      name: 'RangeError',
      message: `sitemap-a.xml holds ${maxBytes} bytes at most`,
    });
    const wide = define({
      k: {
        keys: function* () {
          for (let i = 0; i <= 50_000; i++) yield { key: String(i) };
        },
        entries: () => ['/'],
      },
    });
    await assert.rejects(get(wide, '/sitemap.xml'), /50000 sitemaps/);
  });

  it('passes on the error of a callback', async () => {
    const mine = new Error('db lost');
    const fail = (): never => {
      throw mine;
    };
    const site = define({
      list: fail,
      late: async function* () {
        yield '/a';
        fail();
      },
      keyed: { keys: fail, entries: fail, version: fail },
    });
    for (const path of [
      '/sitemap.xml',
      '/sitemap-list.xml',
      '/sitemap-late.xml',
      '/sitemap-keyed.a.xml',
    ]) {
      await assert.rejects(get(site, path), (error) => error === mine, path);
    }
  });

  it('stops at a bad address, and at one that only looks right', async () => {
    for (const url of ['', 'about', 'example.com/a', '//cdn.example.com/a']) {
      const site = define({ p: [url] }, quiet);
      await assert.rejects(get(site, '/sitemap-p.xml'), TypeError, url);
    }
  });

  it('reports problems, and a request fails if no page is usable', async () => {
    const heard: Issue[] = [];
    const site = define(
      { a: ['x', '/a'], b: ['x'] },
      {
        skipInvalid: true,
        onIssue: (issue) => {
          heard.push(issue);
        },
      }
    );
    assert.strictEqual(
      locs((await get(site, '/sitemap-a.xml')).text).length,
      1
    );

    assert.deepStrictEqual(
      heard.map(({ effect, url }) => [effect, url]),
      [['entry-dropped', 'x']]
    );

    await assert.rejects(get(site, '/sitemap-b.xml'), {
      name: 'TypeError',
      message: /sitemap-b\.xml.*No entry is usable/,
    });
  });

  it('says where the sitemaps are, and answers there', async () => {
    const sitemapBase = 'https://cdn.example.com/maps';
    const site = define({ a: ['/'] }, { sitemapBase });
    assert.deepStrictEqual(site.submission, {
      url: `${sitemapBase}/sitemap.xml`,
      robotsTxt: `Sitemap: ${sitemapBase}/sitemap.xml`,
      needs: 'robots.txt',
    });

    assert.deepStrictEqual(locs((await get(site, '/maps/sitemap.xml')).text), [
      `${sitemapBase}/sitemap-a.xml`,
    ]);
    assert.strictEqual((await get(site, '/maps/sitemap-a.xml')).status, 200);
    assert.strictEqual((await get(site, '/sitemap-a.xml')).status, 404);
    assert.strictEqual((await get(site, '/spam/sitemap.xml')).status, 404);
  });

  it('has a `fetch` that works on its own', async () => {
    const { fetch } = define({ a: ['/'] });
    const { status } = await fetch(new Request(`${hostname}/sitemap.xml`));
    assert.strictEqual(status, 200);
  });

  it('checks the options at once', () => {
    const refused = (
      sitemaps: unknown,
      message: RegExp,
      options: object = {}
    ): void => {
      assert.throws(
        () => define(sitemaps as SiteOptions['sitemaps'], options),
        message
      );
    };
    refused({ 'a.b': [] }, /"a\.b"/);
    refused({ '': [] }, /name of a sitemap/);
    refused({ a: 'urls.txt' }, /entries of the sitemap "a"/);
    refused({ a: ['/'].values() }, /each request/);
    refused({ a: undefined }, /entries of the sitemap "a"/);
    refused({ a: { keys: () => [], entries: [] } }, /must be functions/);
    refused({}, /hostname/, { hostname: 'example.com' });
    refused({}, /sitemapBase/, { sitemapBase: 'maps' });
    refused({}, /maxBytes/, { maxBytes: 0 });
    refused({}, /xslUrl/, { xslUrl: 'a.xsl' });
  });

  describe('sitemaps()', () => {
    const keys = Array.from({ length: 200 }, (_, i) => String(i));
    const site = (names = keys): ReturnType<typeof define> =>
      define({
        k: {
          keys: () => names.map((key) => ({ key })),
          entries: (key) => [`/${key}`],
        },
        list: ['/'],
      });
    const namesIn = async (part?: Part, of = site()): Promise<string[]> =>
      (await all(of.sitemaps(part))).map(({ name }) => name);

    it('gives the XML that a request gets', async () => {
      const one = site(['a', 'b']);
      let count = 0;
      for await (const { name, xml } of one.sitemaps()) {
        count++;
        assert.strictEqual(
          (await all(xml)).join(''),
          (await get(one, `/${name}`)).text
        );
      }
      assert.strictEqual(count, 3);
    });

    it('divides them between jobs, and never moves one', async () => {
      const parts: Part[] = ['1/4', '2/4', '3/4', '4/4'];
      const jobs = await Promise.all(parts.map((part) => namesIn(part)));
      assert.deepStrictEqual(jobs.flat().sort(), (await namesIn()).sort());
      for (const names of jobs) {
        assert.ok(names.length > 30 && names.length < 70, String(names.length));
      }
      const more = site(['new', ...keys, '200', '201']);
      for (const [i, part] of parts.entries()) {
        const now = await namesIn(part, more);
        assert.deepStrictEqual(
          jobs[i].filter((name) => !now.includes(name)),
          []
        );
      }
      for (const part of ['0/2', '3/2', '1', 'a/b', '1/0', '1.5/2']) {
        await assert.rejects(namesIn(part as Part), /part must look like 2\/8/);
      }
    });

    it('has no chunks for a group without pages, or without a usable one', async () => {
      const data: Record<string, Entries | undefined> = {
        good: ['/a'],
        gone: undefined,
        empty: [],
        bad: ['x'],
      };
      const some = define(
        {
          k: {
            keys: () => Object.keys(data).map((key) => ({ key })),
            entries: (key) => data[key],
          },
        },
        { skipInvalid: true, ...quiet }
      );
      const lengths: number[] = [];
      for await (const { xml } of some.sitemaps()) {
        lengths.push((await all(xml)).length);
      }
      assert.deepStrictEqual(lengths, [1, 0, 0, 0]);
    });
  });

  it('gives a part of the index', async () => {
    const site = define({ a: ['/'], b: ['/'], c: ['/'] });
    const names = ['sitemap-c.xml', 'sitemap-a.xml', 'sitemap-gone.xml'];
    assert.deepStrictEqual(
      locs((await all(site.index(names))).join('')),
      ['a', 'c'].map((name) => `${hostname}/sitemap-${name}.xml`)
    );

    assert.strictEqual(
      (await all(site.index())).join(''),
      (await get(site, '/sitemap.xml')).text
    );
  });
});
