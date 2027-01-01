import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import {
  formatSitemap,
  readLines,
  type Issue,
  type SitemapEntry,
  type Source,
} from 'sitemap/xml';
import { all, hostname, join, pieces } from './helpers.ts';

const lines = (source: Source): Promise<SitemapEntry[]> =>
  all(readLines(source));

describe('readLines', () => {
  const forms: [string, string, SitemapEntry[]][] = [
    ['a URL', '/a', ['/a']],
    [
      'a URL and a date',
      '/a\t2026-12-01',
      [{ url: '/a', lastmod: '2026-12-01' }],
    ],
    ['a URL and no date', '/a\t', ['/a']],
    ['an object', '{"url":"/a","priority":1}', [{ url: '/a', priority: 1 }]],
    ['spaces around a line', '  /a \n\t{"url":"/b"}', ['/a', { url: '/b' }]],
    ['blank lines', '\n/a\n\n \n/b\n', ['/a', '/b']],
    ['CRLF', '/a\r\n/b\t2026\r\n', ['/a', { url: '/b', lastmod: '2026' }]],
    ['a byte order mark', '\uFEFF/a', ['/a']],
    ['nothing', '', []],
    ['text that is not ASCII', '/é😀', ['/é😀']],
  ];
  for (const [name, text, want] of forms) {
    it(`reads ${name}`, async () => {
      const bytes = new Uint8Array(Buffer.from(text));
      const each = Array.from(bytes, (_, i) => bytes.subarray(i, i + 1));
      assert.deepStrictEqual(await lines(text), want);
      assert.deepStrictEqual(await lines(pieces(text, 1)), want);
      assert.deepStrictEqual(await lines(each), want);
      assert.deepStrictEqual(await lines([gzipSync(text)]), want);
    });
  }

  const list = `${hostname}/1\n\n{"url":"${hostname}/2"\noops\r\n{"url":"${hostname}/3","priority":7}\n${hostname}/4\tnever\n${hostname}/5`;

  it('names the line of each problem, and goes on with skipInvalid', async () => {
    for (const source of [list, pieces(list, 5)]) {
      let line = 0;
      const found: string[] = [];
      const options = {
        skipInvalid: true,
        onIssue: (issue: Issue) => {
          found.push(`${issue.line ?? line} ${issue.effect} ${issue.path}`);
        },
      };
      const onLine = (now: number) => {
        line = now;
      };
      const entries = readLines(source, { ...options, onLine });
      const xml = await join(formatSitemap(entries, options));
      assert.strictEqual(xml.split('<url>').length - 1, 4);
      assert.deepStrictEqual(found, [
        '3 entry-dropped entry',
        '4 entry-dropped url',
        '5 value-dropped priority',
        '6 value-dropped lastmod',
      ]);
    }
  });

  it('stops at a line that it cannot read', async () => {
    const onIssue = () => undefined;
    await assert.rejects(all(readLines(list, { onIssue })), {
      name: 'TypeError',
      message: /line 3/,
    });
  });

  it('shows that the last character is cut off', async () => {
    const cut = new Uint8Array(Buffer.from('/é')).subarray(0, 2);
    assert.deepStrictEqual(await lines([cut]), ['/\uFFFD']);
  });

  it('fails if no line is usable, also with skipInvalid', async () => {
    const options = { skipInvalid: true, onIssue: () => undefined };
    await assert.rejects(all(readLines('{\n{', options)), TypeError);
  });

  it('stops at the signal', async () => {
    const reason = new Error('stop');
    const signal = AbortSignal.abort(reason);
    await assert.rejects(
      all(readLines('/a', { signal })),
      (error) => error === reason
    );
  });
});
