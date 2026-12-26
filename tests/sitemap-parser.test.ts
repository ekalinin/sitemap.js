import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { pipeline as pipe, Writable, Readable, Transform } from 'node:stream';
import {
  parseSitemap,
  XMLToSitemapItemStream,
  ObjectStreamToJSON,
} from '../dist/lib/sitemap-parser.js';
import { parseSitemapIndex } from '../dist/lib/sitemap-index-parser.js';
import type { SitemapStreamOptions } from '../dist/lib/sitemap-stream.js';
import { SitemapStream, streamToPromise } from '../dist/lib/sitemap-stream.js';
import { renderSitemap } from '../dist/lib/sitemap-write.js';
import { ErrorLevel } from '../dist/lib/types.js';
import type { SitemapItem } from '../dist/lib/types.js';
import type { QualifiedTag } from 'sax';
const pipeline = promisify(pipe);
import normalizedSample from './mocks/sampleconfig.normalized.json' with { type: 'json' };

describe('valid content that a SitemapItem cannot hold', () => {
  const NAMESPACES =
    'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1" xmlns:xhtml="http://www.w3.org/1999/xhtml"';
  const page = (path: string, content = ''): string =>
    `<url><loc>https://example.com/${path}</loc>${content}</url>`;
  const video = (content: string): string =>
    page(
      'a',
      `<video:video><video:thumbnail_loc>https://example.com/t.png</video:thumbnail_loc><video:title>T</video:title><video:description>D</video:description>${content}</video:video>`
    );
  const news = (title: string): string =>
    `<news:news><news:publication><news:name>N</news:name><news:language>en</news:language></news:publication><news:publication_date>2026-12-01</news:publication_date><news:title>${title}</news:title></news:news>`;
  const link = (attrs: string): string =>
    `<xhtml:link rel="alternate" href="https://example.com/x" ${attrs}/>`;

  async function parse(
    content: string,
    opts: { level?: ErrorLevel; logger?: false } = {}
  ): Promise<{ items: SitemapItem[]; logged: unknown[][] }> {
    const logged: unknown[][] = [];
    const items: SitemapItem[] = [];
    const parser = new XMLToSitemapItemStream({
      level: ErrorLevel.THROW,
      logger: (...args) => logged.push(args),
      ...opts,
    });
    await pipeline(
      Readable.from([`<urlset ${NAMESPACES}>${content}</urlset>`]),
      parser,
      new Writable({
        objectMode: true,
        write(item: SitemapItem, _encoding, cb): void {
          items.push(item);
          cb();
        },
      })
    );
    assert.deepStrictEqual(parser.errors, []);
    return { items, logged };
  }

  const PRICE = '<video:price currency="EUR">1.99</video:price>';
  const ID = '<video:id type="url">https://example.com/v</video:id>';
  const cases: [name: string, content: string, warnings: RegExp[]][] = [
    ['a repeated video:price', video(PRICE + PRICE), [/video:price/]],
    [
      'three video:id elements',
      video(ID + ID + ID),
      [/more than one video:id/, /more than one video:id/],
    ],
    [
      'the type of a video:id',
      video('<video:id type="tms:program">EP1</video:id>'),
      [/type "tms:program" of video:id/],
    ],
    [
      'the media of an amphtml link',
      page(
        'a',
        '<xhtml:link rel="amphtml" href="https://example.com/x" media="print"/>'
      ),
      [/media attribute of xhtml:link/],
    ],
    [
      'the type of an xhtml:link',
      page('a', link('type="application/rss+xml"')),
      [/type attribute of xhtml:link/],
    ],
    [
      'a second alternate link without hreflang or media',
      page('a', link('') + link('')),
      [/more than one alternate xhtml:link without hreflang or media/],
    ],
    [
      'a second news:news in a page',
      page('a', news('Story 0') + news('Story 1')),
      [/second news:news/],
    ],
    [
      'an xhtml:link outside <url>',
      link('hreflang="de"') + page('a'),
      [/xhtml:link outside <url>/],
    ],
  ];

  for (const [name, content, warnings] of cases) {
    it(`logs a warning, not an error, for ${name}`, async () => {
      const { items, logged } = await parse(content);
      assert.strictEqual(items.length, 1);
      assert.strictEqual(logged.length, warnings.length);
      for (const [i, warning] of warnings.entries()) {
        assert.strictEqual(logged[i][0], 'warn');
        assert.match(String(logged[i][1]), warning);
      }
    });
  }

  const lastPrices: [string, string, object][] = [
    [
      'has fewer attributes',
      '<video:price currency="EUR" type="rent" resolution="HD">1.99</video:price><video:price currency="USD">2.99</video:price>',
      { price: '2.99', 'price:currency': 'USD' },
    ],
    [
      'is empty',
      '<video:price currency="EUR">1.99</video:price><video:price type="purchase"/>',
      { price: '1.99', 'price:currency': 'EUR' },
    ],
    [
      'and the earlier one are empty',
      '<video:price currency="EUR" type="rent"/><video:price type="purchase"/>',
      { price: '', 'price:type': 'purchase' },
    ],
  ];
  for (const [name, prices, expected] of lastPrices) {
    it(`doesn't mix video:price elements when the last one ${name}`, async () => {
      const { items } = await parse(video(prices));
      const kept = Object.entries(items[0].video[0]).filter(([key]) =>
        key.startsWith('price')
      );
      assert.deepStrictEqual(Object.fromEntries(kept), expected);
    });
  }

  it('restores a price only in its own video', async () => {
    const { items } = await parse(
      video(PRICE + '<video:price/>') +
        video('<video:price/>').replace('>T<', '>Second<')
    );
    assert.strictEqual(items[0].video[0].price, '1.99');
    assert.strictEqual(items[1].video[0].title, 'Second');
    assert.strictEqual(items[1].video[0].price, undefined);
  });

  it('logs nothing with logger: false or ErrorLevel.SILENT', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    const content = cases.map(([, xml]) => xml).join('');
    await parse(content, { logger: false });
    const { logged } = await parse(content, { level: ErrorLevel.SILENT });
    assert.deepStrictEqual(logged, []);
    assert.strictEqual(warn.mock.callCount(), 0);
  });

  it('logs nothing when nothing is dropped', async () => {
    const { logged } = await parse(
      video(PRICE + ID) +
        video(PRICE + ID) +
        page('b', news('Story 0') + link('') + link('hreflang="de"')) +
        page('c', news('Story 1') + link('') + link('media="print"'))
    );
    assert.deepStrictEqual(logged, []);
  });

  it('keeps the first news:news of each page and ignores the others', async () => {
    const { items } = await parse(
      page('a', news('Story 0') + news('Story 1')) + page('b', news('Story 2'))
    );
    assert.deepStrictEqual(
      items.map((item) => item.news),
      ['Story 0', 'Story 2'].map((title) => ({
        publication: { name: 'N', language: 'en' },
        publication_date: '2026-12-01',
        title,
      }))
    );
  });

  it('keeps news:news outside <url> out of every page', async () => {
    const outside = news('Outside');
    const { items, logged } = await parse(
      outside + page('a', news('Story 0')) + outside + page('b') + outside
    );
    assert.deepStrictEqual(
      items.map((item) => item.news?.title),
      ['Story 0', undefined]
    );

    assert.deepStrictEqual(
      logged.map(([, message]) => message),
      Array(3).fill('news:news outside <url> is ignored')
    );
  });

  it('keeps links outside <url> out of every page', async () => {
    const outside = link('hreflang="de"') + link('');
    const { items } = await parse(
      outside + page('a') + outside + page('b', link('hreflang="fr"')) + outside
    );
    assert.deepStrictEqual(
      items.map(({ links, androidLink }) => ({ links, androidLink })),
      [
        { links: [], androidLink: undefined },
        {
          links: [{ lang: 'fr', url: 'https://example.com/x' }],
          androidLink: undefined,
        },
      ]
    );
  });
});

describe('parseSitemap', () => {
  it('parses xml into sitemap-items', async () => {
    const urls = await parseSitemap(
      createReadStream(resolve(import.meta.dirname, './mocks/alltags.xml'), {
        encoding: 'utf8',
      })
    );
    assert.deepStrictEqual(urls, normalizedSample.urls);
  });

  it('rejects malformed file', async () => {
    await assert.rejects(async () =>
      parseSitemap(
        createReadStream(
          resolve(import.meta.dirname, './mocks/unescaped-lt.xml'),
          {
            encoding: 'utf8',
          }
        )
      )
    );
  });

  it('reads back tabs and line breaks that SitemapStream wrote', async () => {
    const sms = new SitemapStream();
    sms.end({
      url: 'https://example.com/',
      img: [{ url: 'https://example.com/a.png', caption: 'one\r\ntwo\rthree' }],
      video: [
        {
          thumbnail_loc: 'https://example.com/t.png',
          title: 'title',
          description: 'description',
          gallery_loc: 'https://example.com/gallery',
          'gallery_loc:title': 'one\ttwo\nthree',
        },
      ],
    });
    const [item] = await parseSitemap(
      Readable.from([await streamToPromise(sms)])
    );
    assert.strictEqual(item.img[0].caption, 'one\r\ntwo\rthree');
    assert.strictEqual(item.video[0]['gallery_loc:title'], 'one\ttwo\nthree');
  });
});

describe('XMLToSitemapItemStream', () => {
  it('stream parses XML', async () => {
    const sitemap: SitemapItem[] = [];
    await pipeline(
      createReadStream(resolve(import.meta.dirname, './mocks/alltags.xml'), {
        encoding: 'utf8',
      }),
      new XMLToSitemapItemStream(),
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          sitemap.push(chunk);
          cb();
        },
      })
    );
    assert.deepStrictEqual(sitemap, normalizedSample.urls);
  });

  it('stream parses bad XML', async () => {
    const sitemap: SitemapStreamOptions[] = [];
    const logger = mock.fn();
    await pipeline(
      createReadStream(
        resolve(import.meta.dirname, './mocks/bad-tag-sitemap.xml'),
        {
          encoding: 'utf8',
        }
      ),
      new XMLToSitemapItemStream({ logger }),
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          sitemap.push(chunk);
          cb();
        },
      })
    );
    assert.deepStrictEqual(sitemap, normalizedSample.urls);
    assert.strictEqual(logger.mock.callCount(), 2);
    assert.strictEqual(logger.mock.calls[0].arguments[1], 'unhandled tag');
    assert.strictEqual(logger.mock.calls[0].arguments[2], 'foo');
  });

  it('stream parses bad XML - silently', async () => {
    const sitemap: SitemapStreamOptions[] = [];
    const logger = mock.fn();
    await pipeline(
      createReadStream(
        resolve(import.meta.dirname, './mocks/bad-tag-sitemap.xml'),
        {
          encoding: 'utf8',
        }
      ),
      new XMLToSitemapItemStream({ logger, level: ErrorLevel.SILENT }),
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          sitemap.push(chunk);
          cb();
        },
      })
    );
    assert.deepStrictEqual(sitemap, normalizedSample.urls);
    assert.strictEqual(logger.mock.callCount(), 0);
  });

  it('stream parses good XML - at a noisy setting without throwing', async () => {
    const sitemap: SitemapStreamOptions[] = [];
    await pipeline(
      createReadStream(resolve(import.meta.dirname, './mocks/alltags.xml'), {
        encoding: 'utf8',
      }),
      new XMLToSitemapItemStream({ level: ErrorLevel.THROW }),
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          sitemap.push(chunk);
          cb();
        },
      })
    );
    assert.deepStrictEqual(sitemap, normalizedSample.urls);
  });

  it('stream parses bad XML - noisily', async () => {
    const sitemap: SitemapStreamOptions[] = [];
    await assert.rejects(() =>
      pipeline(
        createReadStream(
          resolve(import.meta.dirname, './mocks/bad-tag-sitemap.xml'),
          {
            encoding: 'utf8',
          }
        ),
        new XMLToSitemapItemStream({ level: ErrorLevel.THROW }),
        new Writable({
          objectMode: true,
          write(chunk, a, cb): void {
            sitemap.push(chunk);
            cb();
          },
        })
      )
    );
  });

  it('stream parses XML with cdata', async () => {
    const sitemap: SitemapStreamOptions[] = [];
    await pipeline(
      createReadStream(
        resolve(import.meta.dirname, './mocks/alltags.cdata.xml'),
        {
          encoding: 'utf8',
        }
      ),
      new XMLToSitemapItemStream(),
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          sitemap.push(chunk);
          cb();
        },
      })
    );
    assert.deepStrictEqual(sitemap, normalizedSample.urls);
  });

  it('parses CDATA in <loc> tags (issue #445)', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc><![CDATA[https://example.com/page1]]></loc>
  </url>
</urlset>`;
    const results = await parseSitemap(Readable.from(xml));
    assert.strictEqual(results.length, 1);
    assert.strictEqual(results[0].url, 'https://example.com/page1');
  });

  it('parses CDATA in <image:loc> tags (issue #445)', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>https://example.com/page</loc>
    <image:image>
      <image:loc><![CDATA[https://example.com/image.jpg]]></image:loc>
    </image:image>
  </url>
</urlset>`;
    const results = await parseSitemap(Readable.from(xml));
    assert.strictEqual(results.length, 1);
    assert.strictEqual(results[0].url, 'https://example.com/page');
    assert.strictEqual(results[0].img.length, 1);
    assert.strictEqual(results[0].img[0].url, 'https://example.com/image.jpg');
  });

  it('validates URLs in CDATA sections', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc><![CDATA[invalid-url]]></loc>
  </url>
</urlset>`;
    const stream = new XMLToSitemapItemStream({ level: ErrorLevel.THROW });
    const promise = pipeline(
      Readable.from(xml),
      stream,
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          cb();
        },
      })
    );
    await assert.rejects(promise, {
      message: /must use http:\/\/ or https:\/\/ protocol/,
    });
  });

  it('reads <expires>', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://example.com/page</loc>
    <expires>2030-01-01T00:00:00.000Z</expires>
  </url>
</urlset>`;
    const items: SitemapItem[] = [];
    await pipeline(
      Readable.from(xml),
      new XMLToSitemapItemStream({ level: ErrorLevel.THROW }),
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          items.push(chunk);
          cb();
        },
      })
    );
    assert.strictEqual(items.length, 1);
    assert.strictEqual(items[0].expires, '2030-01-01T00:00:00.000Z');
  });

  it('reports an <expires> that is not a date', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://example.com/page</loc>
    <expires>tomorrow</expires>
  </url>
</urlset>`;
    const items: SitemapItem[] = [];
    const logger = mock.fn();
    const parser = new XMLToSitemapItemStream({ logger });
    await pipeline(
      Readable.from(xml),
      parser,
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          items.push(chunk);
          cb();
        },
      })
    );
    assert.strictEqual(items[0].expires, undefined);
    assert.strictEqual(logger.mock.calls.length, 1);
    assert.strictEqual(logger.mock.calls[0].arguments[0], 'warn');
    assert.match(
      logger.mock.calls[0].arguments[1] as string,
      /Invalid expires date format "tomorrow"/
    );
    assert.strictEqual(parser.errors.length, 1);
    assert.match(
      parser.errors[0].message,
      /Invalid expires date format "tomorrow"/
    );
  });

  it('parses CDATA as ordinary character data in any tag', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
  <url>
    <loc>https://example.com/page</loc>
    <priority><![CDATA[0.5]]></priority>
    <video:video>
      <video:thumbnail_loc><![CDATA[https://example.com/thumb.jpg]]></video:thumbnail_loc>
      <video:title>title</video:title>
      <video:description>description</video:description>
    </video:video>
  </url>
</urlset>`;
    const results = await parseSitemap(Readable.from(xml));
    assert.strictEqual(results.length, 1);
    assert.strictEqual(results[0].priority, 0.5);
    assert.strictEqual(
      results[0].video[0].thumbnail_loc,
      'https://example.com/thumb.jpg'
    );
  });

  it('joins text and CDATA chunks within one element', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
  <url>
    <loc>https://example.com/<![CDATA[page]]></loc>
    <video:video>
      <video:thumbnail_loc>https://example.com/t.jpg</video:thumbnail_loc>
      <video:title>title</video:title>
      <video:description>description</video:description>
      <video:content_loc>https://example.com/v?<![CDATA[x=1&y=2]]></video:content_loc>
    </video:video>
  </url>
</urlset>`;
    const results = await parseSitemap(Readable.from(xml));
    assert.strictEqual(results[0].url, 'https://example.com/page');
    assert.strictEqual(
      results[0].video[0].content_loc,
      'https://example.com/v?x=1&y=2'
    );
  });

  it('keeps whitespace between text, CDATA and comment chunks', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
  <url>
    <loc>https://example.com/page</loc>
    <video:video>
      <video:thumbnail_loc>https://example.com/t.jpg</video:thumbnail_loc>
      <video:title>  Episode <![CDATA[One]]>  </video:title>
      <video:description>foo <!-- note --> bar</video:description>
    </video:video>
  </url>
</urlset>`;
    const results = await parseSitemap(Readable.from(xml));
    assert.strictEqual(results[0].video[0].title, 'Episode One');
    assert.strictEqual(results[0].video[0].description, 'foo  bar');
  });

  it('trims whitespace around CDATA content like text content', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
  <url>
    <loc>https://example.com/page</loc>
    <changefreq><![CDATA[ daily ]]></changefreq>
    <video:video>
      <video:thumbnail_loc><![CDATA[
        https://example.com/t.jpg
      ]]></video:thumbnail_loc>
      <video:title>title</video:title>
      <video:description>description</video:description>
    </video:video>
  </url>
</urlset>`;
    const results = await parseSitemap(Readable.from(xml));
    assert.strictEqual(results[0].changefreq, 'daily');
    assert.strictEqual(
      results[0].video[0].thumbnail_loc,
      'https://example.com/t.jpg'
    );
  });

  it('matches tags by XML namespace URI rather than prefix', async () => {
    const customPrefixXml = `<ns0:urlset xmlns:ns0="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:ns1="http://www.google.com/schemas/sitemap-image/1.1" xmlns:xh="http://www.w3.org/1999/xhtml"><ns0:url><ns0:loc>https://example.com/a</ns0:loc><ns1:image><ns1:loc>https://example.com/i.png</ns1:loc></ns1:image><xh:link rel="alternate" hreflang="en" href="https://example.com/en" /></ns0:url></ns0:urlset>`;
    const customPrefixResults = await parseSitemap(
      Readable.from([customPrefixXml])
    );
    assert.deepStrictEqual(customPrefixResults, [
      {
        img: [{ url: 'https://example.com/i.png' }],
        video: [],
        links: [{ lang: 'en', url: 'https://example.com/en' }],
        url: 'https://example.com/a',
      },
    ]);

    const defaultNsChildXml = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/a</loc><image xmlns="http://www.google.com/schemas/sitemap-image/1.1"><loc>https://example.com/i.png</loc></image></url></urlset>`;
    const defaultNsParser = new XMLToSitemapItemStream({
      level: ErrorLevel.THROW,
    });
    const defaultNsResults: SitemapItem[] = await Readable.from([
      defaultNsChildXml,
    ])
      .compose(defaultNsParser)
      .toArray();
    assert.deepStrictEqual(defaultNsResults, [
      {
        img: [{ url: 'https://example.com/i.png' }],
        video: [],
        links: [],
        url: 'https://example.com/a',
      },
    ]);

    const indexXml = `<si:sitemapindex xmlns:si="http://www.sitemaps.org/schemas/sitemap/0.9"><si:sitemap><si:loc>https://example.com/sub.xml</si:loc></si:sitemap></si:sitemapindex>`;
    const indexResults = await parseSitemapIndex(Readable.from([indexXml]));
    assert.deepStrictEqual(indexResults, [
      { url: 'https://example.com/sub.xml' },
    ]);
  });

  it('matches every extension by namespace, with its attributes', async () => {
    const xml = `<s:urlset xmlns:s="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:v="http://www.google.com/schemas/sitemap-video/1.1" xmlns:n="http://www.google.com/schemas/sitemap-news/0.9" xmlns:m="http://www.google.com/schemas/sitemap-mobile/1.0"><s:url><s:loc>https://example.com/a</s:loc><m:mobile/><v:video><v:title>T</v:title><v:restriction relationship="deny">US</v:restriction></v:video><n:news><n:publication><n:name>N</n:name><n:language>en</n:language></n:publication><n:title>H</n:title></n:news></s:url></s:urlset>`;
    const parser = new XMLToSitemapItemStream({ level: ErrorLevel.THROW });
    const items: SitemapItem[] = await Readable.from([xml])
      .compose(parser)
      .toArray();
    assert.strictEqual(parser.error, null);
    assert.deepStrictEqual(items, [
      {
        img: [],
        video: [
          {
            tag: [],
            thumbnail_loc: '',
            title: 'T',
            description: '',
            restriction: 'US',
            'restriction:relationship': 'deny',
          },
        ],
        links: [],
        url: 'https://example.com/a',
        news: {
          publication: { name: 'N', language: 'en' },
          publication_date: '',
          title: 'H',
        },
      },
    ]);
  });

  for (const [description, xmlns, child, unhandled] of [
    [
      'a familiar local name',
      '',
      '<thing xmlns="urn:custom"><loc>https://example.com/WRONG</loc></thing>',
      ['{unrecognized}thing', '{unrecognized}loc'],
    ],
    [
      'a familiar prefix',
      ' xmlns:image="urn:custom"',
      '<image:image><image:loc>https://example.com/WRONG</image:loc></image:image>',
      ['{unrecognized}image:image', '{unrecognized}image:loc'],
    ],
    [
      'a news element',
      ' xmlns:news="urn:custom"',
      '<news:news><news:title>WRONG</news:title></news:news>',
      ['{unrecognized}news:news', '{unrecognized}news:title'],
    ],
  ] as const) {
    it(`ignores ${description} in an unrecognized namespace`, async () => {
      const xml = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${xmlns}><url><loc>https://example.com/a</loc>${child}</url></urlset>`;
      const parser = new XMLToSitemapItemStream({ level: ErrorLevel.SILENT });
      const items: SitemapItem[] = await Readable.from([xml])
        .compose(parser)
        .toArray();
      assert.deepStrictEqual(items, [
        { img: [], video: [], links: [], url: 'https://example.com/a' },
      ]);
      const messages = parser.errors.map((error) => error.message);
      for (const tag of unhandled) {
        assert.ok(messages.includes(`unhandled tag: ${tag}`), tag);
      }
    });
  }

  it('lets a subclass call super.onOpenTag() with only the tag', async () => {
    class Subclass extends XMLToSitemapItemStream {
      protected override onOpenTag(tag: QualifiedTag): void {
        super.onOpenTag(tag);
      }
    }
    const xml =
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:h="http://www.w3.org/1999/xhtml"><url><loc>https://example.com/a</loc><h:link rel="alternate" hreflang="en" href="https://example.com/en"/></url></urlset>';
    const items: SitemapItem[] = await Readable.from([xml])
      .compose(new Subclass({ level: ErrorLevel.THROW }))
      .toArray();
    assert.deepStrictEqual(items[0].links, [
      { lang: 'en', url: 'https://example.com/en' },
    ]);
  });

  it('ignores a recognized name that has a second colon', async () => {
    const xml =
      '<s:urlset xmlns:s="http://www.sitemaps.org/schemas/sitemap/0.9"><s:url><s:loc>https://example.com/a</s:loc><s:loc:x>https://example.com/WRONG</s:loc:x></s:url></s:urlset>';
    const parser = new XMLToSitemapItemStream({ level: ErrorLevel.SILENT });
    const items: SitemapItem[] = await Readable.from([xml])
      .compose(parser)
      .toArray();
    assert.strictEqual(items[0].url, 'https://example.com/a');
    assert.strictEqual(
      parser.errors[0].message,
      'unhandled tag: {unrecognized}s:loc:x'
    );
  });

  it('does not repeat a long namespace URI for every tag', async () => {
    const xml = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:x="urn:${'a'.repeat(50000)}"><url><loc>https://example.com/a</loc>${'<x:a/>'.repeat(100)}</url></urlset>`;
    let logged = 0;
    const count = (...args: unknown[]): void => {
      logged += args.join(' ').length;
    };
    const parser = new XMLToSitemapItemStream({
      logger: count,
    });
    await Readable.from([xml]).compose(parser).toArray();
    assert.strictEqual(parser.errorCount, 100);
    assert.ok(logged < xml.length, `logged ${logged} characters`);
  });

  it('matches tags by name if the sitemap declares no namespace', async () => {
    const xml =
      '<urlset><url><loc>https://example.com/a</loc><priority>0.5</priority></url></urlset>';
    assert.deepStrictEqual(await parseSitemap(Readable.from([xml])), [
      {
        img: [],
        video: [],
        links: [],
        url: 'https://example.com/a',
        priority: 0.5,
      },
    ]);
  });

  it('rejects loc values that fail URL parsing', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://exa mple.com/page</loc>
  </url>
</urlset>`;
    const stream = new XMLToSitemapItemStream({ level: ErrorLevel.THROW });
    const promise = pipeline(
      Readable.from(xml),
      stream,
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          cb();
        },
      })
    );
    await assert.rejects(promise, { message: /is not a valid URL/ });
  });
});

describe('ObjectStreamToJSON', () => {
  it('turns a stream of sitemapItems to string', async () => {
    let sitemap = '';
    const items = [{ foo: 'bar' }, { fizz: 'buzz' }];
    const itemsSource = [...items];
    const readable = new Readable({
      objectMode: true,
      read(size): void {
        this.push(itemsSource.shift());
        if (!itemsSource.length) {
          this.push(null);
        }
      },
    });
    await pipeline(
      readable,
      new ObjectStreamToJSON(),
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          sitemap += chunk;
          cb();
        },
      })
    );
    assert.strictEqual(sitemap, JSON.stringify(items));
  });
});

describe('XMLToSitemapItemStream filtering', () => {
  it('filters items during parsing using Transform stream', async () => {
    const sitemap: SitemapItem[] = [];

    const filterStream = new Transform({
      objectMode: true,
      transform(chunk: SitemapItem, encoding, callback): void {
        if (chunk.url.includes('roosterteeth.com')) {
          callback(undefined, chunk);
        } else {
          callback();
        }
      },
    });

    await pipeline(
      createReadStream(resolve(import.meta.dirname, './mocks/alltags.xml'), {
        encoding: 'utf8',
      }),
      new XMLToSitemapItemStream(),
      filterStream,
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          sitemap.push(chunk);
          cb();
        },
      })
    );

    assert.ok(sitemap.length > 0);
    sitemap.forEach((item) => {
      assert.ok(item.url.includes('roosterteeth.com'));
    });
  });

  it('deletes items matching exclusion criteria', async () => {
    const sitemap: SitemapItem[] = [];

    const excludeFilter = new Transform({
      objectMode: true,
      transform(chunk: SitemapItem, encoding, callback): void {
        if (chunk.url.includes('roosterteeth')) {
          callback();
        } else {
          callback(undefined, chunk);
        }
      },
    });

    await pipeline(
      createReadStream(resolve(import.meta.dirname, './mocks/alltags.xml'), {
        encoding: 'utf8',
      }),
      new XMLToSitemapItemStream(),
      excludeFilter,
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          sitemap.push(chunk);
          cb();
        },
      })
    );

    assert.ok(sitemap.length > 0);
    sitemap.forEach((item) => {
      assert.ok(!item.url.includes('roosterteeth'));
    });
  });

  it('filters items based on priority', async () => {
    const sitemap: SitemapItem[] = [];

    const priorityFilter = new Transform({
      objectMode: true,
      transform(chunk: SitemapItem, encoding, callback): void {
        if (chunk.priority !== undefined && chunk.priority >= 0.5) {
          callback(undefined, chunk);
        } else {
          callback();
        }
      },
    });

    await pipeline(
      createReadStream(resolve(import.meta.dirname, './mocks/alltags.xml'), {
        encoding: 'utf8',
      }),
      new XMLToSitemapItemStream(),
      priorityFilter,
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          sitemap.push(chunk);
          cb();
        },
      })
    );

    sitemap.forEach((item) => {
      assert.notStrictEqual(item.priority, undefined);
      assert.ok(item.priority! >= 0.5);
    });
  });

  it('counts filtered and dropped items', async () => {
    let keptCount = 0;
    let droppedCount = 0;
    const sitemap: SitemapItem[] = [];

    const countingFilter = new Transform({
      objectMode: true,
      transform(chunk: SitemapItem, encoding, callback): void {
        if (chunk.changefreq) {
          keptCount++;
          callback(undefined, chunk);
        } else {
          droppedCount++;
          callback();
        }
      },
    });

    await pipeline(
      createReadStream(resolve(import.meta.dirname, './mocks/alltags.xml'), {
        encoding: 'utf8',
      }),
      new XMLToSitemapItemStream(),
      countingFilter,
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          sitemap.push(chunk);
          cb();
        },
      })
    );

    assert.strictEqual(keptCount + droppedCount, normalizedSample.urls.length);
    assert.strictEqual(keptCount, sitemap.length);
    assert.ok(sitemap.length > 0);
  });

  it('chains multiple filters together', async () => {
    const sitemap: SitemapItem[] = [];

    const priorityFilter = new Transform({
      objectMode: true,
      transform(chunk: SitemapItem, encoding, callback): void {
        if (chunk.priority !== undefined) {
          callback(undefined, chunk);
        } else {
          callback();
        }
      },
    });

    const changefreqFilter = new Transform({
      objectMode: true,
      transform(chunk: SitemapItem, encoding, callback): void {
        if (chunk.changefreq) {
          callback(undefined, chunk);
        } else {
          callback();
        }
      },
    });

    await pipeline(
      createReadStream(resolve(import.meta.dirname, './mocks/alltags.xml'), {
        encoding: 'utf8',
      }),
      new XMLToSitemapItemStream(),
      priorityFilter,
      changefreqFilter,
      new Writable({
        objectMode: true,
        write(chunk, a, cb): void {
          sitemap.push(chunk);
          cb();
        },
      })
    );

    sitemap.forEach((item) => {
      assert.notStrictEqual(item.priority, undefined);
      assert.ok(item.changefreq);
    });
  });
});

describe('XMLToSitemapItemStream xhtml:link', () => {
  const urlset =
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">';

  for (const [name, link] of [
    [
      'an unsupported rel',
      '<xhtml:link rel="canonical" href="https://a.com/x"/>',
    ],
    ['a missing href', '<xhtml:link rel="alternate" hreflang="de"/>'],
  ]) {
    it(`does not push an empty link for ${name}`, async () => {
      const items = await parseSitemap(
        Readable.from([
          `${urlset}<url><loc>https://a.com/</loc>${link}</url></urlset>`,
        ])
      );
      assert.strictEqual(items.length, 1);
      assert.deepStrictEqual(items[0].links, []);
    });
  }
});

describe('alternate link with media', () => {
  const media = 'only screen and (max-width: 640px)';
  const mobile = `<xhtml:link rel="alternate" media="${media}" href="https://m.a.com/"/>`;
  const android =
    '<xhtml:link rel="alternate" href="android-app://com.example/a"/>';
  const parse = async (links: string) => {
    const logger = mock.fn();
    const [item]: SitemapItem[] = await Readable.from([
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml"><url><loc>https://a.com/</loc>${links}</url></urlset>`,
    ])
      .pipe(new XMLToSitemapItemStream({ logger }))
      .toArray();
    assert.equal(logger.mock.callCount(), 0);
    return item;
  };

  it('is returned in links, not as androidLink', async () => {
    const plain = { img: [], video: [], url: 'https://a.com/' };
    assert.deepEqual(await parse(mobile), {
      ...plain,
      links: [{ url: 'https://m.a.com/', media }],
    });
    const german = mobile.replace('media', 'hreflang="de" media');
    assert.deepEqual(await parse(german), {
      ...plain,
      links: [{ lang: 'de', url: 'https://m.a.com/', media }],
    });
  });

  it('is kept beside an androidLink after parsing and writing', async () => {
    for (const links of [mobile + android, android + mobile]) {
      const item = await parse(links);
      const xml = await renderSitemap({
        hostname: 'https://a.com',
        entries: [item],
      });
      assert.ok(xml.includes(mobile), xml);
      assert.ok(xml.includes(android), xml);
    }
  });
});
