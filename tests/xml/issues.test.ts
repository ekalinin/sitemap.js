import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatIndex,
  formatSitemap,
  renderSitemap,
  type FormatOptions,
  type SitemapEntry,
} from 'sitemap/xml';
import { count, hostname, join, render } from './helpers.ts';

const rows: SitemapEntry[] = ['/1', 'bad', '/3'];

describe('a page with an unusable URL', () => {
  it('stops the run, whether or not somebody listens', async () => {
    let heard = 0;
    const onIssue = (): void => {
      heard++;
    };
    await assert.rejects(renderSitemap({ hostname, entries: rows }), TypeError);
    await assert.rejects(
      renderSitemap({ hostname, entries: rows, onIssue }),
      TypeError
    );
    assert.strictEqual(heard, 1);
  });

  it('is left out and reported with skipInvalid', async () => {
    const heard: unknown[] = [];
    const xml = await renderSitemap({
      hostname,
      entries: rows,
      skipInvalid: true,
      onIssue: ({ effect, path, url }) => {
        heard.push([effect, path, url]);
      },
    });
    assert.strictEqual(count(xml, '<url>'), 2);
    assert.deepStrictEqual(heard, [['entry-dropped', 'url', 'bad']]);
  });

  it('stops the run anyway if no page is left', async () => {
    for (const format of [formatSitemap, formatIndex]) {
      const chunks: string[] = [];
      await assert.rejects(async () => {
        for await (const chunk of format(['a', 'b'], {
          skipInvalid: true,
          onIssue: () => undefined,
        })) {
          chunks.push(chunk);
        }
      }, TypeError);
      assert.deepStrictEqual(chunks, []);
    }
  });

  it('closes the source', async () => {
    let closed = false;
    function* source(): Generator<string> {
      try {
        yield 'bad';
        yield '/2';
      } finally {
        closed = true;
      }
    }
    await assert.rejects(
      join(formatSitemap(source(), { hostname })),
      TypeError
    );
    assert.ok(closed);
  });
});

describe('onIssue', () => {
  it('hears about one entry before the next is asked for', async () => {
    const log: string[] = [];
    function* source(): Generator<SitemapEntry> {
      for (const url of ['/1', '/2']) {
        log.push(`asked ${url}`);
        yield { url, priority: 7, lastmod: 'never' };
      }
    }
    await renderSitemap({
      hostname,
      entries: source(),
      onIssue: ({ url, path }) => {
        log.push(`${url} ${path}`);
      },
    });

    assert.deepStrictEqual(log, [
      'asked /1',
      '/1 lastmod',
      '/1 priority',
      'asked /2',
      '/2 lastmod',
      '/2 priority',
    ]);
  });

  it('can stop the run with its own error', async () => {
    const mine = new Error('mine');
    await assert.rejects(
      render(
        { url: '/', priority: 7 },
        {
          onIssue: () => {
            throw mine;
          },
        }
      ),
      (error) => error === mine
    );
  });

  it('defaults to a warning on the console', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    const run = (options: FormatOptions): Promise<string> =>
      join(
        formatSitemap(['bad', { url: '/a', priority: 7 }], {
          hostname,
          ...options,
        })
      );
    await run({ skipInvalid: true });
    const lines = warn.mock.calls.map(({ arguments: [line] }) => String(line));
    assert.strictEqual(lines.length, 2);
    assert.match(lines[0], /^bad: url /);
    assert.match(lines[1], /^\/a: priority /);

    await assert.rejects(run({}), /^TypeError: bad: url /);
    assert.strictEqual(warn.mock.callCount(), 2);
  });

  it('hears once about each other host', async () => {
    const heard: unknown[] = [];
    const xml = await renderSitemap({
      hostname,
      entries: [
        '/a',
        'https://b.example/1',
        'https://b.example/2',
        'http://example.com/',
        'https://example.com.evil.example/',
        `${hostname}/c`,
      ],
      onIssue: ({ effect, path, url }) => {
        heard.push([effect, path, url]);
      },
    });
    assert.strictEqual(count(xml, '<url>'), 6);
    assert.deepStrictEqual(heard, [
      ['warning', 'url', 'https://b.example/1'],
      ['warning', 'url', 'http://example.com/'],
      ['warning', 'url', 'https://example.com.evil.example/'],
    ]);
  });
});
