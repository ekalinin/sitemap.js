import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import {
  SitemapAndIndexStream,
  SitemapIndexStream,
  SitemapStream,
  XMLToSitemapIndexStream,
  XMLToSitemapItemStream,
  streamToPromise,
  type SitemapItemLoose,
} from '../dist/index.js';

const url = 'https://example.com/a';
const sitemap = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1" xmlns:x="http://example.com/x"><url x:y="z"><loc>${url}</loc><news:news><news:title>t</news:title></news:news><news:news><news:title>u</news:title></news:news><video:video><video:title>v</video:title><video:price currency="EUR">1</video:price><video:price currency="USD">2</video:price></video:video></url></urlset>`;
const index = `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${url}.xml</loc></sitemap></sitemapindex>`;
const sink = (): Writable =>
  new Writable({ write: (_chunk, _encoding, callback) => callback() });
const quiet = { logger: false } as const;

/** Gives the instance a value for each name, as the fields of a subclass do. */
function withFields<T extends object>(instance: T, names: string[]): T {
  for (const name of names) {
    Object.defineProperty(instance, name, {
      value: 'mine',
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return instance;
}
const areUntouched = (instance: object, names: string[]): void => {
  for (const name of names) {
    assert.strictEqual(Reflect.get(instance, name), 'mine', name);
  }
};

const written = async (
  stream: SitemapStream | SitemapIndexStream,
  ...items: string[]
): Promise<string> => {
  const xml = streamToPromise(stream);
  for (const item of items) stream.write(item);
  stream.end();
  return (await xml).toString();
};
const read = (xml: string, parser: Writable & Readable): Promise<unknown[]> =>
  Readable.from([xml]).pipe(parser).toArray();

describe('fields that a subclass had in 10.0.0', () => {
  it('compile and keep their own values', async () => {
    class Counting extends SitemapStream {
      private itemCount = 0;
      private checked = false;
      _transform(
        ...[item, encoding, callback]: Parameters<SitemapStream['_transform']>
      ): void {
        this.itemCount++;
        this.checked = true;
        super._transform(item, encoding, callback);
      }

      get seen(): [number, boolean] {
        return [this.itemCount, this.checked];
      }
    }
    const stream = new Counting();
    await written(stream, `${url}1`, `${url}2`, `${url}3`);
    assert.deepStrictEqual(stream.seen, [3, true]);
  });

  it('number the sitemaps of SitemapAndIndexStream as before', async () => {
    const indexes: number[] = [];
    class Numbered extends SitemapAndIndexStream {
      private sitemapCount = 0;
      constructor() {
        super({
          limit: 1,
          getSitemapStream: (i) => {
            this.sitemapCount++;
            indexes.push(i);
            const stream = new SitemapStream();
            return [`${url}${i}.xml`, stream, stream.pipe(sink())];
          },
        });
      }

      get opened(): number {
        return this.sitemapCount;
      }
    }
    const stream = new Numbered();
    await written(stream, `${url}1`, `${url}2`, `${url}3`);
    assert.deepStrictEqual([indexes, stream.opened], [[0, 1, 2], 3]);
  });

  it('can have the name of anything that came later in SitemapStream', async () => {
    const names = [
      'undeclaredPrefixes',
      'itemCount',
      'declareMissingNamespaces',
      'checked',
      'headIfFirst',
      'renderedXML',
      'countItem',
    ];
    const stream = withFields(new SitemapStream(), names);
    assert.strictEqual(
      await written(stream, url),
      await written(new SitemapStream(), url)
    );
    areUntouched(stream, names);
  });

  it('can have the name of anything that came later in the index streams', async () => {
    const names = [
      'indexedSitemaps',
      'indexBytes',
      'countIndexEntry',
      'reportOverLimit',
    ];
    const stream = withFields(new SitemapIndexStream(), names);
    assert.strictEqual(
      await written(stream, url),
      await written(new SitemapIndexStream(), url)
    );
    areUntouched(stream, names);

    const more = [
      ...names,
      'sitemapCount',
      'startSitemap',
      'reportOversized',
      'writeMeasured',
    ];
    const split = (): SitemapAndIndexStream =>
      new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: (i) => {
          const each = withFields(new SitemapStream(), ['checked']);
          return [`${url}${i}.xml`, each, each.pipe(sink())];
        },
      });
    const both = withFields(split(), more);
    assert.strictEqual(
      await written(both, url, url),
      await written(split(), url, url)
    );
    areUntouched(both, more);
  });

  it('can have the name of anything that came later in the parsers', async () => {
    const names = [
      'saxParser',
      'textCounts',
      'inUrl',
      'hasNews',
      'ignoringNews',
      'seenVideoTags',
      'earlierVideo',
      'warn',
      'warnDropped',
      'targetFor',
      'unhandledAttr',
    ];
    const pages = withFields(new XMLToSitemapItemStream(quiet), names);
    const items = (await read(sitemap, pages)) as SitemapItemLoose[];
    assert.deepStrictEqual(
      items,
      await read(sitemap, new XMLToSitemapItemStream(quiet))
    );
    assert.strictEqual(items[0].url, url);
    areUntouched(pages, names);

    const sitemaps = withFields(new XMLToSitemapIndexStream(quiet), [
      'saxParser',
    ]);
    assert.deepStrictEqual(await read(index, sitemaps), [
      { url: `${url}.xml` },
    ]);
    areUntouched(sitemaps, ['saxParser']);
  });

  it('leaves the streams usable behind a Proxy', async () => {
    const pages = new SitemapStream();
    const xml = streamToPromise(pages);
    const proxy = new Proxy(pages, {});
    proxy.write(url);
    proxy.end();
    assert.match(
      (await xml).toString(),
      /<loc>https:\/\/example.com\/a<\/loc>/
    );

    const parser = new XMLToSitemapItemStream(quiet);
    const items = parser.toArray();
    const reader = new Proxy(parser, {});
    reader.write(sitemap);
    reader.end();
    assert.strictEqual((await items)[0].url, url);
  });
});
