import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';
import {
  formatIndex,
  formatSitemap,
  readIndex,
  readSitemap,
  renderSitemap,
  type SitemapUrl,
  type Source,
} from 'sitemap/xml';
import {
  all,
  first,
  count,
  hostname,
  join,
  NAMESPACES,
  page,
  pieces,
  read,
  sitemap,
} from './helpers.ts';

const mock = (name: string): string =>
  readFileSync(joinPath(import.meta.dirname, '..', 'mocks', name), 'utf8');
const video = (content = ''): string =>
  `<video:video><video:thumbnail_loc>${hostname}/t.jpg</video:thumbnail_loc><video:title>T</video:title><video:description>D</video:description>${content}</video:video>`;
const publication =
  '<news:publication><news:name>N</news:name><news:language>en</news:language></news:publication>';
const news = (title: string): string =>
  `<news:news>${publication}<news:publication_date>2026-12-01</news:publication_date><news:title>${title}</news:title></news:news>`;
const link = (attributes: string): string => `<xhtml:link ${attributes}/>`;
const href = `href="${hostname}/x"`;

const full: SitemapUrl = {
  url: '/a?b=1&c=2',
  lastmod: '2026-12-01T10:00:00+01:00',
  changefreq: 'daily',
  priority: 0.5,
  img: ['/i.jpg', { url: '/j.jpg' }],
  video: [
    {
      thumbnail_loc: '/t.jpg?a=1&b=2',
      title: 'A <title> & more',
      description: 'Two\nlines',
      content_loc: '/v.mp4',
      player_loc: '/player',
      duration: 28_800,
      expiration_date: '2030-01-01',
      rating: 4.5,
      view_count: 0,
      publication_date: '2026-12-01',
      tag: ['one', 'two'],
      family_friendly: false,
      restriction: { allow: ['DE', 'FR'] },
      requires_subscription: true,
      uploader: { name: 'Me', info: '/me' },
      platform: { deny: ['web', 'tv'] },
      live: true,
    },
    { thumbnail_loc: '/t.jpg', title: 'T', description: 'D', uploader: 'Me' },
  ],
  news: {
    publication: { name: 'The Times', language: 'en' },
    publication_date: '2999-01-01',
    title: 'News & more',
  },
  links: [
    { lang: 'de', url: '/de' },
    { media: 'only screen and (max-width: 640px)', url: '/m' },
  ],
};

describe('readSitemap', () => {
  it('fails for a document that ends before its first element', async () => {
    for (const xml of [
      '<?xml version="1.0"?>',
      '<?xml version="1.0"?>\n<!-- cut -->\n',
    ]) {
      for (const read of [readSitemap, readIndex]) {
        await assert.rejects(all<unknown>(read(xml)), {
          name: 'TypeError',
          message: 'This is not a sitemap or an index. It has no element',
        });
      }
    }
  });

  it('reads every field, in one form', async () => {
    const xml = await renderSitemap({
      hostname,
      entries: [full],
      onIssue: () => undefined,
    });
    const { pages, issues } = await read(xml);
    const first = (full.video as object[])[0];
    assert.deepStrictEqual(issues, []);
    assert.deepStrictEqual(pages, [
      {
        ...full,
        url: `${hostname}/a?b=1&c=2`,
        img: [{ url: `${hostname}/i.jpg` }, { url: `${hostname}/j.jpg` }],
        video: [
          {
            ...first,
            thumbnail_loc: `${hostname}/t.jpg?a=1&b=2`,
            content_loc: `${hostname}/v.mp4`,
            player_loc: `${hostname}/player`,
            uploader: { name: 'Me', info: `${hostname}/me` },
          },
          {
            thumbnail_loc: `${hostname}/t.jpg`,
            title: 'T',
            description: 'D',
            uploader: { name: 'Me' },
            tag: [],
          },
        ],
        links: [
          { lang: 'de', url: `${hostname}/de` },
          { media: 'only screen and (max-width: 640px)', url: `${hostname}/m` },
        ],
      },
    ]);
  });

  it('gives what can be written back as the same XML', async () => {
    const options = { hostname, onIssue: () => undefined };
    const xml = await renderSitemap({ entries: ['/', full], ...options });
    const again = formatSitemap(readSitemap(xml), options);
    assert.strictEqual(await join(again), xml);
  });

  it('keeps the 21,753 videos of a real sitemap', async () => {
    const { pages } = await read(mock('perf-data.xml'));
    const videos = pages.reduce((sum, { video }) => sum + video.length, 0);
    assert.strictEqual(videos, 21_753);
    const options = { hostname, onIssue: () => undefined };
    const once = await renderSitemap({ entries: pages, ...options });
    assert.strictEqual(count(once, '<video:video>'), 21_753);
    const twice = formatSitemap(readSitemap(once, options), options);
    assert.ok((await join(twice)) === once, 'writes other XML the second time');
  });

  it('gives empty lists for what a page lacks', async () => {
    const { pages } = await read(sitemap(page('a') + page('b', video())));
    assert.deepStrictEqual(pages[0], {
      url: `${hostname}/a`,
      img: [],
      video: [],
      links: [],
    });
    assert.deepStrictEqual(pages[1].video[0].tag, []);
  });

  it('does not share lists between pages', async () => {
    const { pages } = await read(sitemap(page('a') + page('b')));
    assert.notStrictEqual(pages[0].img, pages[1].img);
  });

  it('leaves an address as it is in the file', async () => {
    const { pages, issues } = await read(
      sitemap(
        '<url><loc>/a</loc><image:image><image:loc>i.jpg</image:loc></image:image></url>'
      )
    );
    assert.strictEqual(pages[0].url, '/a');
    assert.deepStrictEqual(pages[0].img, [{ url: 'i.jpg' }]);
    assert.deepStrictEqual(issues, []);
  });

  it('leaves warnings to the function that writes', async () => {
    const xml = sitemap(page('a', news('Old') + video()));
    assert.deepStrictEqual((await read(xml)).heard, []);
  });
});

describe('readSitemap, text', () => {
  const texts: [string, string, string][] = [
    [
      'CDATA',
      '<![CDATA[https://a.example/?a=1&b=2]]>',
      'https://a.example/?a=1&b=2',
    ],
    [
      'text around CDATA',
      ' https://a.example/<![CDATA[b]]>c ',
      'https://a.example/bc',
    ],
    ['a comment', 'https://a.example/<!-- no -->b', 'https://a.example/b'],
    ['an entity', 'https://a.example/&amp;&#233;', 'https://a.example/&é'],
    [
      'line breaks around it',
      '\n  https://a.example/\r\n',
      'https://a.example/',
    ],
    [
      'an unknown element in it',
      'https://a.example/<b>no</b>c',
      'https://a.example/c',
    ],
  ];
  for (const [name, text, url] of texts) {
    it(`reads ${name}`, async () => {
      const xml = sitemap(`<url><loc>${text}</loc></url>`);
      for (const source of [xml, pieces(xml, 1), pieces(xml, 7)]) {
        assert.strictEqual((await read(source)).pages[0].url, url);
      }
    });
  }

  it('keeps spaces between text and CDATA', async () => {
    const title = 'a <![CDATA[ b ]]> c';
    const { pages } = await read(sitemap(page('a', news(title))));
    assert.strictEqual(pages[0].news?.title, 'a  b  c');
  });

  it('reports a text that is too long, and goes on', async () => {
    const long = 'x'.repeat(65_537);
    const xml = sitemap(
      page('a', news(long)) + page('b', news('x'.repeat(65_536)))
    );
    const { pages, heard, issues } = await read(xml);
    assert.deepStrictEqual(heard, [['value-dropped', 'news']]);
    assert.match(issues[0].message, /title.+65536 characters/);
    assert.deepStrictEqual(
      pages.map((one) => one.news?.title.length),
      [undefined, 65_536]
    );
  });
});

const signalled = () => {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe('readSitemap, sources', () => {
  const xml = sitemap(page('é😀') + page('b'));
  const urls = [`${hostname}/é😀`, `${hostname}/b`];
  const bytes = (text: string, encoding: BufferEncoding = 'utf8') =>
    new Uint8Array(Buffer.from(text, encoding));
  const split = (all: Uint8Array, length: number): Uint8Array[] =>
    Array.from({ length: Math.ceil(all.length / length) }, (_, i) =>
      all.subarray(i * length, (i + 1) * length)
    );
  const latin = `<?xml version="1.0" encoding="ISO-8859-1"?>${sitemap(page('é'))}`;
  const gzip = new Uint8Array(gzipSync(xml));
  const sources: [string, () => Source, string[]][] = [
    ['text', () => xml, urls],
    ['a list of texts', () => pieces(xml, 3), urls],
    ['bytes, one at a time', () => split(bytes(xml), 1), urls],
    ['bytes with a byte order mark', () => [bytes(`\uFEFF${xml}`)], urls],
    ['UTF-16', () => [bytes(`\uFEFF${xml}`, 'utf16le')], urls],
    [
      'the encoding in the XML',
      () => [bytes(latin, 'latin1')],
      [`${hostname}/é`],
    ],
    ['gzip', () => [gzip], urls],
    ['gzip, one byte at a time', () => split(gzip, 1), urls],
    ['an empty chunk before gzip', () => [new Uint8Array(), gzip], urls],
    ['a Node.js stream', () => Readable.from([gzip]), urls],
    ['a fetch body', () => new Response(xml).body as Source, urls],
  ];
  for (const [name, source, want] of sources) {
    it(`reads ${name}`, async () => {
      const { pages } = await read(source());
      assert.deepStrictEqual(
        pages.map(({ url }) => url),
        want
      );
    });
  }

  it('waits for the cleanup of a source, and passes on its error', async () => {
    const failed = new Error('cleanup');
    const source = async function* () {
      try {
        yield xml;
      } finally {
        await new Promise((_, fail) => setTimeout(fail, 5, failed));
      }
    };
    await assert.rejects(
      first(readSitemap(source())),
      (error) => error === failed
    );
  });

  it('is a step for pipeline()', async () => {
    const seen: string[] = [];
    await pipeline(
      Readable.from([gzip]),
      (source: AsyncIterable<Uint8Array>) => readSitemap(source),
      async (pages: AsyncIterable<SitemapUrl>) => {
        for await (const { url } of pages) seen.push(url);
      }
    );
    assert.deepStrictEqual(seen, urls);
  });

  for (const [name, source] of [
    ['a missing body', null],
    ['a number', 1],
    ['a list of numbers', [1, 2]],
    ['bytes that are not in a list', Buffer.from(xml)],
  ] as [string, unknown][]) {
    it(`refuses ${name}`, async () => {
      await assert.rejects(read(source as Source), {
        name: 'TypeError',
        message: /source/,
      });
    });
  }

  for (const [name, broken] of [
    ['cut off', gzip.subarray(0, 60)],
    [
      'damaged',
      new Uint8Array([...gzip.subarray(0, 20), ...Array(50).fill(7)]),
    ],
  ] as const) {
    it(`fails with a reason if the gzip data is ${name}`, async () => {
      await assert.rejects(read([broken]), {
        name: 'TypeError',
        message: /gzip/,
      });
    });
  }

  for (const [name, start] of [
    ['text', bytes(xml.slice(0, -20))],
    ['gzip', gzip.subarray(0, 60)],
  ] as const) {
    it(`passes on the error of a source of ${name}`, async () => {
      const offline = new Error('offline');
      const source = async function* () {
        yield start;
        throw offline;
      };
      await assert.rejects(read(source()), (error) => error === offline);
    });

    it(`closes a source of ${name} if you leave the loop`, async () => {
      const chunk = name === 'gzip' ? gzip : bytes(xml);
      const closed = signalled();
      const source = async function* () {
        try {
          yield chunk;
          yield new Uint8Array(1);
        } finally {
          closed.resolve();
        }
      };
      await first(readSitemap(source()));
      await closed.promise;
    });

    // Gzip is read ahead, so there is a read to stop when you leave
    const stalled: [string, (closed: () => void) => Source][] = [
      [
        'a web stream',
        (closed) =>
          new ReadableStream<Uint8Array>({
            start: (controller) =>
              controller.enqueue(name === 'gzip' ? gzip : bytes(xml)),
            cancel: closed,
          }) as Source,
      ],
      [
        'a Node.js stream',
        (closed) => {
          const stream = new Readable({
            read: () => undefined,
            destroy(error, done) {
              closed();
              done(error);
            },
          });
          stream.push(name === 'gzip' ? gzip : bytes(xml));
          return stream;
        },
      ],
    ];
    for (const [kind, open] of stalled) {
      it(
        `leaves and closes ${kind} of ${name} that stopped sending`,
        { timeout: 5000 },
        async () => {
          const left = signalled();
          await first(readSitemap(open(left.resolve)));
          await left.promise;
          const limited = signalled();
          await assert.rejects(
            read(open(limited.resolve), { maxEntries: 1 }),
            RangeError
          );
          await limited.promise;
        }
      );
    }
  }
});

describe('readSitemap, bad data', () => {
  const bad: [string, string, [string, string][]][] = [
    ['a date', '<lastmod>never</lastmod>', [['value-dropped', 'lastmod']]],
    ['an empty date', '<lastmod/>', [['value-dropped', 'lastmod']]],
    [
      'a word',
      '<changefreq>often</changefreq>',
      [['value-dropped', 'changefreq']],
    ],
    ['a number', '<priority>high</priority>', [['value-dropped', 'priority']]],
    ['an empty number', '<priority/>', [['value-dropped', 'priority']]],
    [
      'a hexadecimal number',
      '<priority>0x1</priority>',
      [['value-dropped', 'priority']],
    ],
    [
      'a number out of range',
      '<priority>5.0</priority>',
      [['value-dropped', 'priority']],
    ],
    [
      'a repeated value',
      '<priority>1</priority><priority>0</priority>',
      [['value-dropped', 'priority']],
    ],
    [
      'an image without an address',
      '<image:image><image:loc/></image:image>',
      [['value-dropped', 'img[0]']],
    ],
    [
      'a link without an address',
      link('rel="alternate" hreflang="de"'),
      [['value-dropped', 'links[0]']],
    ],
    [
      'a video without a title',
      '<video:video/>',
      [['value-dropped', 'video[0]']],
    ],
    ['a second news entry', news('A') + news('B'), [['value-dropped', 'news']]],
    [
      'news without a publication',
      '<news:news><news:publication/><news:title>T</news:title></news:news>',
      [['value-dropped', 'news']],
    ],
    ...(
      [
        ['duration', '-100'],
        ['duration', '1.5'],
        ['rating', '10.5'],
        ['view_count', 'many'],
        ['family_friendly', 'maybe'],
        ['expiration_date', 'later'],
        ['restriction', 'DE'],
        ['content_loc', ''],
        ['uploader', ''],
      ] as const
    ).map(([tag, text]): [string, string, [string, string][]] => [
      `video:${tag} with "${text}"`,
      video(`<video:${tag}>${text}</video:${tag}>`),
      [['value-dropped', `video[0].${tag}`]],
    ]),
    [
      'an empty tag',
      video('<video:tag>a</video:tag><video:tag/>'),
      [['value-dropped', 'video[0].tag[1]']],
    ],
  ];
  for (const [name, content, want] of bad) {
    it(`reports ${name}, and goes on`, async () => {
      const { pages, heard } = await read(
        sitemap(page('a', content) + page('b'))
      );
      assert.deepStrictEqual(heard, want);
      assert.strictEqual(pages.length, 2);
    });
  }

  it('keeps the first of two addresses, and reports the second', async () => {
    const { pages, heard } = await read(sitemap(page('a', '<loc>/b</loc>')));
    assert.strictEqual(pages[0].url, `${hostname}/a`);
    assert.deepStrictEqual(heard, [['value-dropped', 'url']]);
  });

  it('leaves out only the bad value', async () => {
    const { pages } = await read(
      sitemap(
        page(
          'a',
          `<priority>1</priority><priority>0</priority>${news('A')}${news('B')}<video:video/>${video('<video:duration>-1</video:duration>')}`
        )
      )
    );
    assert.strictEqual(pages[0].priority, 1);
    assert.strictEqual(pages[0].news?.title, 'A');
    assert.strictEqual(pages[0].video.length, 1);
    assert.ok(!('duration' in pages[0].video[0]));
  });

  it('says why a page, a video or a news entry is left out', async () => {
    const xml = sitemap(
      `<url><priority>1</priority></url><url><loc> </loc></url>${page('a', `<video:video><video:thumbnail_loc>t</video:thumbnail_loc><video:title/></video:video><news:news><news:publication><news:name>N</news:name></news:publication></news:news>`)}`
    );
    const { issues } = await read(xml);
    assert.deepStrictEqual(
      issues.map(({ effect, path, message }) => `${effect} ${path} ${message}`),
      [
        'entry-dropped url is missing',
        'entry-dropped url is empty',
        'value-dropped video[0] has no usable title. It must be text',
        'value-dropped news has no usable publication. It has no language',
      ]
    );
  });

  it('counts the places in the file, also of what it leaves out', async () => {
    const { heard } = await read(
      sitemap(page('a', '<video:video/><image:image/><video:video/>'))
    );
    assert.deepStrictEqual(
      heard.map(([, path]) => path),
      ['video[0]', 'img[0]', 'video[1]']
    );
  });

  it('names the page in every problem, also if its address comes last', async () => {
    const { issues } = await read(
      sitemap(`<url><lastmod>never</lastmod><loc>${hostname}/late</loc></url>`)
    );
    assert.strictEqual(issues[0].url, `${hostname}/late`);
  });

  it('prints problems with the line if nobody listens', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    await all(
      readSitemap(sitemap(`\n${page('a', '<lastmod>never</lastmod>')}`))
    );

    assert.deepStrictEqual(
      warn.mock.calls.map((call) => call.arguments),
      [[`line 2: ${hostname}/a: lastmod must be a date, such as 2026-12-01`]]
    );
  });

  it('stops with the error that onIssue throws', async () => {
    const strict = new Error('strict');
    const seen: string[] = [];
    await assert.rejects(
      async () => {
        const xml = sitemap(page('a') + page('b', '<lastmod/>') + page('c'));
        const onIssue = () => {
          throw strict;
        };
        for await (const { url } of readSitemap(xml, { onIssue }))
          seen.push(url);
      },
      (error) => error === strict
    );
    assert.deepStrictEqual(seen, [`${hostname}/a`]);
  });
});

describe('readSitemap, what it does not support', () => {
  const unsupported: [string, string, string[]][] = [
    [
      'fields that Google dropped',
      '<image:image><image:loc>/i</image:loc><image:caption>C</image:caption></image:image>',
      ['img[0].caption'],
    ],
    [
      'a price of a video',
      video('<video:price currency="EUR">1</video:price>'),
      ['video[0].price'],
    ],
    [
      'an attribute',
      video('<video:player_loc autoplay="ap=1">/p</video:player_loc>'),
      ['video[0].player_loc:autoplay'],
    ],
    [
      'a type of a link',
      link(`rel="alternate" hreflang="de" type="text/html" ${href}`),
      ['links[0]:type'],
    ],
    ['an AMP link', link(`rel="amphtml" ${href}`), ['links[0]']],
    [
      'a link to an app',
      link('rel="alternate" href="android-app://a"'),
      ['links[0]'],
    ],
    ['an element of the page', '<expires>2026-12-01</expires>', ['expires']],
    [
      'an element inside a value',
      '<lastmod><b/>2026-12-01</lastmod>',
      ['lastmod.b'],
    ],
  ];
  for (const [name, content, want] of unsupported) {
    it(`reports ${name}, and keeps the rest`, async () => {
      const { pages, heard } = await read(sitemap(page('a', content)));
      assert.deepStrictEqual(
        heard,
        want.map((path) => ['unsupported', path])
      );
      assert.strictEqual(pages.length, 1);
    });
  }

  it('keeps the values that have an unknown attribute', async () => {
    const { pages } = await read(
      sitemap(
        page(
          'a',
          link(`rel="Alternate" hreflang="de" type="text/html" ${href}`) +
            video('<video:player_loc autoplay="ap=1">/p</video:player_loc>')
        )
      )
    );
    assert.deepStrictEqual(pages[0].links, [
      { lang: 'de', url: `${hostname}/x` },
    ]);
    assert.strictEqual(pages[0].video[0].player_loc, '/p');
  });

  it('keeps both the language and the media of a link', async () => {
    const both = link(`rel="alternate" hreflang="de" media="print" ${href}`);
    const { pages } = await read(sitemap(page('a', both)));
    assert.deepStrictEqual(pages[0].links, [
      { lang: 'de', media: 'print', url: `${hostname}/x` },
    ]);
  });

  it('goes on after an unknown element with others in it', async () => {
    const unknown = '<x><y/><loc>no</loc><url/></x>';
    const { pages, heard } = await read(
      sitemap(unknown + page('a', `${unknown}<priority>1</priority>`))
    );
    assert.deepStrictEqual(heard, [
      ['unsupported', 'x'],
      ['unsupported', 'x'],
    ]);

    assert.deepStrictEqual(
      pages.map(({ url, priority }) => [url, priority]),
      [[`${hostname}/a`, 1]]
    );
  });

  it('reports an element outside a page once, with its line', async () => {
    const outside = `\n${link(`rel="alternate" hreflang="de" ${href}`)}<other><loc>no</loc></other>\n`;
    const { pages, issues } = await read(sitemap(outside + page('a')));
    assert.deepStrictEqual(pages[0].links, []);
    assert.deepStrictEqual(
      issues.map(({ effect, path, line }) => [effect, path, line]),
      [
        ['unsupported', 'xhtml:link', 2],
        ['unsupported', 'other', 2],
      ]
    );
  });

  it('leaves names out of what it reads', async () => {
    const { pages } = await read(
      sitemap(page('a', '<__proto__><loc>no</loc></__proto__><constructor/>'))
    );
    assert.deepStrictEqual(Object.keys(pages[0]).sort(), [
      'img',
      'links',
      'url',
      'video',
    ]);
  });
});

describe('readSitemap, namespaces', () => {
  it('goes by the namespace and not by the prefix', async () => {
    const { pages, issues } = await read(
      `<s:urlset xmlns:s="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:x="http://www.w3.org/1999/xhtml"><s:url><s:loc>/a</s:loc><image xmlns="http://www.google.com/schemas/sitemap-image/1.1"><loc>/i</loc></image><x:link rel="alternate" hreflang="de" href="/de"/></s:url></s:urlset>`
    );
    assert.deepStrictEqual(issues, []);
    assert.deepStrictEqual(pages, [
      {
        url: '/a',
        img: [{ url: '/i' }],
        video: [],
        links: [{ lang: 'de', url: '/de' }],
      },
    ]);
  });

  it('reads a sitemap without a namespace', async () => {
    const { pages } = await read('<urlset><url><loc>/a</loc></url></urlset>');
    assert.strictEqual(pages[0].url, '/a');
  });

  for (const [name, child, path] of [
    ['a familiar name', '<thing xmlns="urn:x"><loc>no</loc></thing>', 'thing'],
    [
      'a familiar prefix',
      '<image:image xmlns:image="urn:x"><image:loc>no</image:loc></image:image>',
      'image:image',
    ],
    [
      'a second colon',
      '<s:loc:x xmlns:s="http://www.sitemaps.org/schemas/sitemap/0.9">no</s:loc:x>',
      's:loc:x',
    ],
  ]) {
    it(`ignores ${name} in another namespace`, async () => {
      const { pages, heard } = await read(sitemap(page('a', child)));
      assert.deepStrictEqual(heard, [['unsupported', path]]);
      assert.strictEqual(pages[0].url, `${hostname}/a`);
      assert.deepStrictEqual(pages[0].img, []);
    });
  }
});

describe('readSitemap, documents that it refuses', () => {
  const NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
  const documents: [string, string, RegExp][] = [
    ['nothing', '', /XML/],
    ['a file path', 'sitemap.xml', /XML/],
    ['JSON', '{"error":1}', /XML/],
    ['a web page', '<html><body>Down</body></html>', /<html>/],
    [
      'HTML that is not XML',
      '<!doctype html><html lang=en><br></html>',
      /XML|<html>/,
    ],
    ['a feed', '<rss version="2.0"><channel/></rss>', /<rss>/],
    [
      'a wrong namespace',
      '<urlset xmlns="https://www.sitemaps.org/schemas/sitemap/0.9"/>',
      /https:\/\/www\.sitemaps\.org/,
    ],
    ['an index', `<sitemapindex ${NS}/>`, /readIndex/],
    ['a cut-off file', `<urlset ${NS}><url><loc>/a</loc></url>`, /XML/],
    ['a bare &', `<urlset ${NS}><url><loc>/a?b&c</loc></url></urlset>`, /XML/],
    [
      'an entity of its own',
      `<!DOCTYPE urlset [<!ENTITY x "y">]><urlset ${NS}><url><loc>&x;</loc></url></urlset>`,
      /XML/,
    ],
    [
      'an undeclared prefix',
      `<urlset ${NS}><url><loc>/a</loc><image:image/></url></urlset>`,
      /image/,
    ],
  ];
  for (const [name, xml, message] of documents) {
    it(`fails on ${name}`, async () => {
      await assert.rejects(read(xml), { name: 'TypeError', message });
      await assert.rejects(read(pieces(xml, 1)), {
        name: 'TypeError',
        message,
      });
    });
  }

  it('fails on an entity of HTML', async () => {
    await assert.rejects(read(sitemap(page('a&nbsp;b'))), TypeError);
  });

  it('names the line of an error', async () => {
    await assert.rejects(read(sitemap('\n\n</oops>')), /line 3/);
  });

  it('gives the pages before an error, however the text is split', async () => {
    const xml = sitemap(`${page('a')}${page('b')}</oops>${page('c')}`);
    for (const source of [xml, pieces(xml, 1), pieces(xml, 50)]) {
      const urls: string[] = [];
      await assert.rejects(async () => {
        for await (const { url } of readSitemap(source)) urls.push(url);
      }, TypeError);
      assert.deepStrictEqual(urls, [`${hostname}/a`, `${hostname}/b`]);
    }
  });

  it('reads an empty sitemap', async () => {
    assert.deepStrictEqual((await read(`<urlset ${NS}/>`)).pages, []);
  });
});

describe('readSitemap, limits', () => {
  const numbered = function* (size: number): Generator<string> {
    yield `<urlset ${NAMESPACES}>`;
    for (let i = 0; i < size; i++) yield page(String(i));
    yield '</urlset>';
  };

  it('reads 50,000 pages, and fails on the next', async () => {
    assert.strictEqual((await read(numbered(50_000))).pages.length, 50_000);
    await assert.rejects(read(numbered(50_001)), {
      name: 'RangeError',
      message: /50,?000/,
    });
  });

  it('takes another limit, and gives the pages up to it', async () => {
    const urls: string[] = [];
    await assert.rejects(async () => {
      const options = { maxEntries: 2 };
      for await (const { url } of readSitemap(
        [...numbered(3)].join(''),
        options
      ))
        urls.push(url);
    }, RangeError);
    assert.strictEqual(urls.length, 2);
    const { pages } = await read(numbered(50_001), {
      maxEntries: Infinity,
    });
    assert.strictEqual(pages.length, 50_001);
  });

  it('refuses a limit that is not a number', async () => {
    await assert.rejects(read(sitemap(''), { maxEntries: NaN }), TypeError);
  });

  it('counts the pages that it leaves out', async () => {
    const xml = sitemap('<url/><url/><url/>');
    await assert.rejects(read(xml, { maxEntries: 2 }), RangeError);
  });

  it('fails on one page that never ends, before it fills the memory', async () => {
    let sent = 0;
    const endless = function* (content: string): Generator<string> {
      yield `<urlset ${NAMESPACES}><url><loc>/a</loc>`;
      while (sent < 60_000_000) {
        sent += content.length;
        yield content;
      }
    };
    const image = '<image:image><image:loc>/i</image:loc></image:image>';
    await assert.rejects(read(endless(image.repeat(1000))), RangeError);
  });

  it('reads a file of more than 50 MB', async () => {
    const spaces = ' '.repeat(1_000_000);
    const file = function* (): Generator<string> {
      yield `<urlset ${NAMESPACES}>`;
      for (let i = 0; i < 60; i++) yield page(String(i), spaces);
      yield '</urlset>';
    };
    assert.strictEqual((await read(file())).pages.length, 60);
  });

  it('stops at the signal', async () => {
    const reason = new Error('stop');
    await assert.rejects(
      read(sitemap(page('a')), { signal: AbortSignal.abort(reason) }),
      (error) => error === reason
    );
    const controller = new AbortController();
    const urls: string[] = [];
    await assert.rejects(
      async () => {
        const { signal } = controller;
        const xml = sitemap(page('a') + page('b'));
        for await (const { url } of readSitemap(xml, { signal })) {
          urls.push(url);
          controller.abort(reason);
        }
      },
      (error) => error === reason
    );
    assert.strictEqual(urls.length, 1);
  });
});

describe('lines', () => {
  const late = `<url>\n<loc>${hostname}/late</loc><lastmod>never</lastmod></url>`;
  const document = [
    `<urlset ${NAMESPACES}>`,
    '<url><lastmod>2026-01-01</lastmod></url>',
    page('ok'),
    '<url><loc>oops</loc></url>',
    late,
    '</urlset>',
  ];

  for (const [name, lineBreak] of [
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ]) {
    const xml = document.join('\n').replaceAll('\n', lineBreak);
    for (const [how, source] of [
      ['in one text', xml],
      ['in chunks of 7', pieces(xml, 7)],
      ['in chunks of 1', pieces(xml, 1)],
    ] as const) {
      it(`names the line of each problem with ${name}, ${how}`, async () => {
        let line = 0;
        const found: string[] = [];
        const onIssue = (issue: { line?: number; path: string }) => {
          found.push(`${issue.line ?? line} ${issue.path}`);
        };
        const entries = readSitemap(source, {
          onIssue,
          onLine: (now) => {
            line = now;
          },
        });
        await join(formatSitemap(entries, { onIssue, skipInvalid: true }));
        assert.deepStrictEqual(found, ['2 url', '4 url', '5 lastmod']);
      });
    }
  }

  it('is where the tag starts, also if the tag goes on', async () => {
    const lines: number[] = [];
    await read(
      sitemap(
        '\n<url\n><loc>/a</loc></url>\n<url\n id="1"><loc>/b</loc></url>'
      ),
      {
        onLine: (line) => lines.push(line),
      }
    );
    assert.deepStrictEqual(lines, [2, 4]);
  });
});

describe('readIndex', () => {
  const NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

  it('reads what formatIndex writes', async () => {
    const refs = [
      { url: `${hostname}/a.xml`, lastmod: '2026-12-01' },
      { url: `${hostname}/b.xml` },
    ];
    const lines: number[] = [];
    const xml = await join(formatIndex(refs));
    const read = readIndex(xml, { onLine: (line) => lines.push(line) });
    assert.deepStrictEqual(await all(read), refs);
    assert.deepStrictEqual(lines, [1, 1]);
  });

  it('reports bad data, and goes on', async () => {
    const heard: string[] = [];
    const xml = `<sitemapindex ${NS}><sitemap/><sitemap><loc>/a</loc><lastmod>never</lastmod><priority>1</priority></sitemap></sitemapindex>`;
    const refs = await all(
      readIndex(xml, {
        onIssue: ({ effect, path }) => {
          heard.push(`${effect} ${path}`);
        },
      })
    );
    assert.deepStrictEqual(refs, [{ url: '/a' }]);
    assert.deepStrictEqual(heard, [
      'entry-dropped url',
      'value-dropped lastmod',
      'unsupported priority',
    ]);
  });

  it('refuses a sitemap, and more sitemaps than the limit', async () => {
    await assert.rejects(all(readIndex(`<urlset ${NS}/>`)), {
      name: 'TypeError',
      message: /readSitemap/,
    });
    const xml = `<sitemapindex ${NS}>${'<sitemap><loc>/a</loc></sitemap>'.repeat(3)}</sitemapindex>`;
    await assert.rejects(all(readIndex(xml, { maxEntries: 2 })), RangeError);
  });
});
