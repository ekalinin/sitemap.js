import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  formatIndex,
  formatSitemap,
  readSitemap,
  renderSitemap,
  type Entries,
} from 'sitemap/xml';
import { all, count, hostname, join } from './helpers.ts';

const HEAD =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';
const NEWS = ' xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"';
const XHTML = ' xmlns:xhtml="http://www.w3.org/1999/xhtml"';
const IMAGE = ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"';
const VIDEO = ' xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"';
const MAX_BYTES = 52_428_800;

function* paths(size: number, length = 0): Generator<string> {
  for (let i = 0; i < size; i++) yield `/${i}${'a'.repeat(length)}`;
}

describe('renderSitemap', () => {
  it('gives the whole sitemap', async () => {
    assert.strictEqual(
      await renderSitemap({
        hostname,
        entries: [
          '/a',
          {
            url: '/b',
            lastmod: '2026-12-01',
            changefreq: 'daily',
            priority: 0.5,
          },
        ],
      }),
      `${HEAD}<url><loc>https://example.com/a</loc></url>` +
        '<url><loc>https://example.com/b</loc><lastmod>2026-12-01</lastmod>' +
        '<changefreq>daily</changefreq><priority>0.5</priority></url></urlset>'
    );
  });

  it('takes any list, or a function that gets one', async () => {
    async function* later(): AsyncGenerator<string> {
      yield '/a';
    }
    const want = await renderSitemap({ hostname, entries: ['/a'] });
    for (const entries of [
      new Set(['/a']),
      later(),
      later,
      (): string[] => ['/a'],
      async (): Promise<string[]> => ['/a'],
    ]) {
      assert.strictEqual(await renderSitemap({ hostname, entries }), want);
    }
  });

  it('accepts a list without pages', async () => {
    assert.strictEqual(
      await renderSitemap({ hostname, entries: [] }),
      `${HEAD}</urlset>`
    );
  });

  it('refuses a file name in place of a list', async () => {
    const entries = 'urls.txt' as unknown as Entries;
    await assert.rejects(renderSitemap({ hostname, entries }), /not a string/);
    await assert.rejects(join(formatIndex(entries as never)), /not a string/);
  });

  it('adds a stylesheet', async () => {
    const xml = await renderSitemap({
      hostname,
      entries: ['/a'],
      xslUrl: '/style.xsl?a=1&b=2',
    });
    assert.ok(
      xml.startsWith(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<?xml-stylesheet type="text/xsl" href="https://example.com/style.xsl?a=1&amp;b=2"?>' +
          '<urlset '
      )
    );

    await assert.rejects(
      renderSitemap({ hostname, entries: ['/a'], xslUrl: 'style.xsl' }),
      /xslUrl/
    );
  });
});

describe('namespaces', () => {
  const img = 'https://example.com/i.png';
  const video = {
    thumbnail_loc: '/t.png',
    title: 'T',
    description: 'D',
    content_loc: '/v.mp4',
  };
  const news = {
    publication: { name: 'N', language: 'en' },
    publication_date: new Date(),
    title: 'T',
  };
  const links = [{ lang: 'de', url: '/de' }];
  const root = (xml: string): string => /<urlset[^>]*>/.exec(xml)![0];
  const declared = (xml: string): string[] =>
    Array.from(root(xml).matchAll(/xmlns:(\w+)/g), ([, name]) => name);
  const quiet = { hostname, onIssue: (): void => undefined };

  it('declares only those that the entries use', async () => {
    for (const [entry, want] of [
      [{}, []],
      [{ img }, ['image']],
      [{ video }, ['video']],
      [{ news }, ['news']],
      [{ links }, ['xhtml']],
      [{ img: [], video: [], links: [] }, []],
      // Left out, so nothing uses the namespace
      [{ img: [{}], video: [{}], links: [{}], news: {} }, []],
      [{ img: [{}, img] }, ['image']],
    ] as [object, string[]][]) {
      const entries = [{ url: '/a', ...entry }] as never;
      const xml = await renderSitemap({ ...quiet, entries });
      assert.deepStrictEqual(declared(xml), want, JSON.stringify(entry));
    }
  });

  it('has the same root in whatever order the entries use them', async () => {
    const entries = [{ video }, { links }, { img }, { news }].map((entry) => ({
      url: '/a',
      ...entry,
    }));
    const one = await renderSitemap({ hostname, entries });
    const other = await renderSitemap({
      hostname,
      entries: entries.toReversed(),
    });
    assert.strictEqual(root(one), root(other));
    assert.strictEqual(
      root(one),
      `${root(HEAD).slice(0, -1)}${NEWS}${XHTML}${IMAGE}${VIDEO}>`
    );
  });

  it('declares one that starts after the first chunk on each entry that uses it', async () => {
    const entries = Array.from({ length: 2000 }, (_, i) => ({
      url: `/${i}`,
      ...(i < 1500 ? { links } : i % 2 ? { img, links } : {}),
    }));
    const xml = await renderSitemap({ hostname, entries });
    assert.deepStrictEqual(declared(xml), ['xhtml']);
    assert.strictEqual(count(xml, `<url${IMAGE}><loc>`), 250);
    assert.strictEqual(count(xml, '<url><loc>'), 1750);

    const pages = await all(
      readSitemap(xml, { onIssue: ({ message }) => assert.fail(message) })
    );
    assert.strictEqual(pages.length, 2000);
    assert.strictEqual(pages.filter((page) => page.img?.length).length, 250);
  });

  it('declares nothing in an index', async () => {
    const xml = await join(formatIndex(['/a.xml'], { hostname }));
    assert.ok(!xml.includes('xmlns:'));
  });
});

describe('formatSitemap', () => {
  it('is a step for pipeline()', async () => {
    let xml = '';
    await pipeline(
      [`${hostname}/a`],
      formatSitemap,
      new Writable({
        write(chunk, _encoding, done) {
          xml += String(chunk);
          done();
        },
      })
    );

    assert.strictEqual(
      xml,
      `${HEAD}<url><loc>https://example.com/a</loc></url></urlset>`
    );
  });

  it('gives chunks before it has read all entries', async () => {
    let asked = 0;
    function* source(): Generator<string> {
      for (const path of paths(10_000)) {
        asked++;
        yield path;
      }
    }
    for await (const chunk of formatSitemap(source(), { hostname })) {
      assert.ok(chunk.length > 0);
      break;
    }
    assert.ok(asked < 1000, `asked for ${asked}`);
  });

  it('holds 50,000 pages at most', async () => {
    const xml = await join(formatSitemap(paths(50_000), { hostname }));
    assert.strictEqual(count(xml, '<url>'), 50_000);
    await assert.rejects(
      join(formatSitemap(paths(50_001), { hostname })),
      RangeError
    );
  });

  it('holds 50 MB at most, counted in bytes', async () => {
    const empty = Buffer.byteLength(`${HEAD}${NEWS}</urlset>`);
    // Each title is 3 bytes per character, so a count of characters is too low
    const news = {
      publication: { name: 'N', language: 'en' },
      publication_date: new Date(),
    };
    const page = (title: string): object => ({
      url: '/a',
      news: { ...news, title },
    });
    const one = Buffer.byteLength(
      await join(formatSitemap([page('a')] as Entries, { hostname }))
    );
    const room = MAX_BYTES - empty - 2 * (one - empty - 1);
    const fill = (bytes: number): string =>
      '日'.repeat(Math.floor(bytes / 3)) + 'a'.repeat(bytes % 3);
    const half = Math.floor(room / 2);
    const fits = [page(fill(half)), page(fill(room - half))] as Entries;
    const over = [page(fill(half)), page(fill(room - half + 1))] as Entries;
    const xml = await join(formatSitemap(fits, { hostname }));
    assert.strictEqual(Buffer.byteLength(xml), MAX_BYTES);
    await assert.rejects(join(formatSitemap(over, { hostname })), RangeError);
  });

  it('stops when the signal says so', async () => {
    const reason = new Error('enough');
    const isReason = (error: unknown): boolean => error === reason;
    const stop = new AbortController();
    function* source(): Generator<string> {
      yield '/1';
      stop.abort(reason);
      yield '/2';
      assert.fail('asked for more');
    }
    const { signal } = stop;
    await assert.rejects(
      join(formatSitemap(source(), { hostname, signal })),
      isReason
    );
    await assert.rejects(join(formatSitemap([], { signal })), isReason);
    await assert.rejects(
      renderSitemap({ hostname, entries: () => assert.fail('asked'), signal }),
      isReason
    );
  });

  it('gives the error of the source', async () => {
    const mine = new Error('mine');
    async function* source(): AsyncGenerator<string> {
      yield '/1';
      throw mine;
    }
    await assert.rejects(
      join(formatSitemap(source(), { hostname })),
      (error) => error === mine
    );
  });
});

describe('formatIndex', () => {
  it('takes addresses with and without a date', async () => {
    assert.strictEqual(
      await join(
        formatIndex(
          [`${hostname}/a.xml`, { url: '/b.xml', lastmod: '2026-12-01' }],
          { hostname }
        )
      ),
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        '<sitemap><loc>https://example.com/a.xml</loc></sitemap>' +
        '<sitemap><loc>https://example.com/b.xml</loc><lastmod>2026-12-01</lastmod></sitemap>' +
        '</sitemapindex>'
    );
  });

  it('holds 50,000 sitemaps at most', async () => {
    const xml = await join(formatIndex(paths(50_000), { hostname }));
    assert.strictEqual(count(xml, '<sitemap>'), 50_000);
    await assert.rejects(
      join(formatIndex(paths(50_001), { hostname })),
      RangeError
    );
  });

  it('writes only what an index can hold', async () => {
    const page = { url: '/a.xml', priority: 1, img: '/i.jpg' };
    const xml = await join(formatIndex([page], { hostname }));
    assert.doesNotMatch(xml, /priority|image/);
  });
});
