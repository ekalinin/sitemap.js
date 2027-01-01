import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatIndex,
  readSet,
  renderSitemap,
  type ReadOptions,
  type Source,
} from 'sitemap/xml';
import { all, first, hostname, join, page, sitemap } from './helpers.ts';

const INDEX = `${hostname}/sitemap.xml`;
const files = (sitemaps: number, each: number) => async (url: string) =>
  url === INDEX
    ? join(
        formatIndex(
          Array.from({ length: sitemaps }, (_, i) => `${hostname}/${i}.xml`)
        )
      )
    : renderSitemap({
        hostname,
        entries: Array.from(
          { length: each },
          (_, i) => `${url.slice(hostname.length, -'.xml'.length)}/${i}`
        ),
      });
const paths = async (
  open: Parameters<typeof readSet>[1],
  options?: ReadOptions
): Promise<string[]> =>
  (await all(readSet(INDEX, open, options))).map(({ url }) =>
    url.slice(hostname.length)
  );

describe('readSet', () => {
  it('reads every sitemap of an index, in order', async () => {
    assert.deepStrictEqual(await paths(files(2, 2)), [
      '/0/0',
      '/0/1',
      '/1/0',
      '/1/1',
    ]);
  });

  it('reads one sitemap, with its lines', async () => {
    const lines: number[] = [];
    const xml = sitemap(`\n${page('a')}\n${page('b')}`);
    const options = { onLine: (line: number) => lines.push(line) };
    assert.deepStrictEqual(await paths(() => xml, options), ['/a', '/b']);
    assert.deepStrictEqual(lines, [2, 3]);
  });

  it('gives lines only for the pages that you get', async () => {
    const lines: number[] = [];
    await paths(files(2, 1), { onLine: (line) => lines.push(line) });
    assert.strictEqual(lines.length, 2);
  });

  it('skips what open does not return', async () => {
    const all = files(3, 1);
    const open = async (url: string) =>
      url.endsWith('/1.xml') ? undefined : all(url);
    assert.deepStrictEqual(await paths(open), ['/0/0', '/2/0']);
    assert.deepStrictEqual(await paths(() => undefined), []);
  });

  it('opens a sitemap only when you get to it', async () => {
    const all = files(3, 1);
    const opened: string[] = [];
    const open = (url: string) => {
      opened.push(url);
      return all(url);
    };
    await first(readSet(INDEX, open));
    assert.deepStrictEqual(opened, [INDEX, `${hostname}/0.xml`]);
  });

  it('finishes the index before it opens the first sitemap', async () => {
    const all = files(2, 1);
    let done = false;
    const index = async function* (): AsyncGenerator<string> {
      yield await all(INDEX);
      done = true;
    };
    const open = (url: string): Source | Promise<Source> => {
      if (url === INDEX) return index();
      assert.ok(done);
      return all(url);
    };
    assert.strictEqual((await paths(open)).length, 2);
  });

  it('counts the limit for each sitemap', async () => {
    assert.strictEqual((await paths(files(2, 3), { maxEntries: 3 })).length, 6);
    await assert.rejects(paths(files(2, 4), { maxEntries: 3 }), RangeError);
  });

  it('stops at the error of open, and at an index in an index', async () => {
    const offline = new Error('offline');
    await assert.rejects(
      paths(() => {
        throw offline;
      }),
      (error) => error === offline
    );
    const all = files(1, 1);
    await assert.rejects(
      paths(() => all(INDEX)),
      TypeError
    );
  });

  it('fails on a document that is neither', async () => {
    await assert.rejects(
      paths(() => '<html/>'),
      TypeError
    );
  });
});
