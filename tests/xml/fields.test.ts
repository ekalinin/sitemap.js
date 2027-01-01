import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderSitemap, type News, type SitemapUrl } from 'sitemap/xml';
import { count, hostname, render, video } from './helpers.ts';

const DAY = 24 * 60 * 60 * 1000;
const news: News = {
  publication: { name: 'The Times', language: 'en' },
  publication_date: new Date(),
  title: 'Title',
};
const inside = (xml: string, tag: string): string | undefined =>
  new RegExp(`<${tag}[ >].*</${tag}>`).exec(xml)?.[0];

describe('the fields of a page', () => {
  it('are written in the order of the schema', async () => {
    const { xml, heard } = await render({
      url: '/a',
      video: {
        live: false,
        platform: { deny: ['web', 'tv'] },
        uploader: { name: 'A & B', info: '/u' },
        requires_subscription: true,
        restriction: { allow: ['DE', 'FR'] },
        family_friendly: true,
        tag: ['one', 'two'],
        publication_date: '2026-12-01',
        view_count: 12,
        rating: 4.5,
        expiration_date: '2027-12-01',
        duration: 60,
        player_loc: '/p',
        ...video,
      },
    });
    assert.deepStrictEqual(heard, []);
    assert.strictEqual(
      inside(xml, 'video:video'),
      '<video:video>' +
        '<video:thumbnail_loc>https://example.com/t.jpg</video:thumbnail_loc>' +
        '<video:title>T</video:title>' +
        '<video:description>D</video:description>' +
        '<video:content_loc>https://example.com/v.mp4</video:content_loc>' +
        '<video:player_loc>https://example.com/p</video:player_loc>' +
        '<video:duration>60</video:duration>' +
        '<video:expiration_date>2027-12-01</video:expiration_date>' +
        '<video:rating>4.5</video:rating>' +
        '<video:view_count>12</video:view_count>' +
        '<video:publication_date>2026-12-01</video:publication_date>' +
        '<video:tag>one</video:tag><video:tag>two</video:tag>' +
        '<video:family_friendly>yes</video:family_friendly>' +
        '<video:restriction relationship="allow">DE FR</video:restriction>' +
        '<video:requires_subscription>yes</video:requires_subscription>' +
        '<video:uploader info="https://example.com/u">A &amp; B</video:uploader>' +
        '<video:platform relationship="deny">web tv</video:platform>' +
        '<video:live>no</video:live>' +
        '</video:video>'
    );
  });

  it('can be an image, a link or news', async () => {
    const { xml, heard } = await render({
      url: '/a',
      img: ['/1.jpg', { url: '/2.jpg' }],
      news: { ...news, publication_date: '2999-01-01' },
      links: [
        { lang: 'de', url: '/de' },
        { media: 'only screen and (max-width: 640px)', url: '/m' },
      ],
    });
    assert.deepStrictEqual(heard, []);
    assert.ok(
      xml.includes(
        '<image:image><image:loc>https://example.com/1.jpg</image:loc></image:image>' +
          '<image:image><image:loc>https://example.com/2.jpg</image:loc></image:image>'
      )
    );

    assert.ok(
      xml.includes(
        '<news:news><news:publication><news:name>The Times</news:name>' +
          '<news:language>en</news:language></news:publication>' +
          '<news:publication_date>2999-01-01</news:publication_date>' +
          '<news:title>Title</news:title></news:news>'
      )
    );

    assert.ok(
      xml.includes(
        '<xhtml:link rel="alternate" hreflang="de" href="https://example.com/de"/>' +
          '<xhtml:link rel="alternate" media="only screen and (max-width: 640px)" href="https://example.com/m"/>'
      )
    );
  });

  it('can be null, as in a database row', async () => {
    const row = {
      url: '/a',
      lastmod: null,
      changefreq: null,
      priority: null,
      img: null,
      video: { ...video, duration: null, tag: null, uploader: null },
      news: null,
      links: null,
    } as unknown as SitemapUrl;
    const { xml, heard } = await render(row);
    assert.deepStrictEqual(heard, []);
    assert.strictEqual(count(xml, '<video:video>'), 1);
    assert.doesNotMatch(xml, /null|duration|priority/);
  });

  it('are escaped, without characters that XML forbids', async () => {
    const { xml } = await render({
      url: '/a',
      video: {
        ...video,
        title: `<b> & "q" ]]> \u0000\u0008\uFFFE\uD800é😀`,
        uploader: { name: 'x', info: '/?a="b"&c' },
      },
      links: [{ lang: '"><evil a="', url: '/de' }],
    });
    assert.match(
      xml,
      /<video:title>&lt;b&gt; &amp; (?:"q"|&quot;q&quot;) \]\]&gt; é😀<\/video:title>/u
    );
    assert.match(xml, /info="https:\/\/example\.com\/\?a=%22b%22&amp;c"/);
    assert.match(xml, /hreflang="&quot;&gt;&lt;evil a=&quot;"/);
  });
});

describe('an unusable value', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['changefreq', { changefreq: 'often' }],
    ['priority', { priority: 1.1 }],
    ['priority', { priority: -0.1 }],
    ['priority', { priority: NaN }],
    ['priority', { priority: '0.5' }],
    ['video.duration', { video: { ...video, duration: 0 } }],
    ['video.duration', { video: { ...video, duration: 28_801 } }],
    ['video.duration', { video: { ...video, duration: 1.5 } }],
    ['video.rating', { video: { ...video, rating: 5.1 } }],
    ['video.view_count', { video: { ...video, view_count: '12' } }],
    ['video.view_count', { video: { ...video, view_count: -1 } }],
    ['video.family_friendly', { video: { ...video, family_friendly: 'yes' } }],
    ['video.expiration_date', { video: { ...video, expiration_date: 'x' } }],
    ['video.uploader', { video: { ...video, uploader: ' ' } }],
    ['video.uploader', { video: { ...video, uploader: { info: '/u' } } }],
    ['video.restriction', { video: { ...video, restriction: {} } }],
    ['video.restriction', { video: { ...video, restriction: { allow: [] } } }],
    [
      'video.restriction',
      { video: { ...video, restriction: { allow: ['DE', 'fr'] } } },
    ],
    [
      'video.restriction',
      { video: { ...video, restriction: { allow: ['DE'], deny: ['FR'] } } },
    ],
    [
      'video.platform',
      { video: { ...video, platform: { allow: ['fridge'] } } },
    ],
    ['video.tag[1]', { video: { ...video, tag: ['a', '', 'b'] } }],
  ];
  for (const [path, entry] of cases) {
    it(`goes alone: ${JSON.stringify(entry).slice(0, 110)}`, async () => {
      const at = path.replace('video', 'video[0]');
      const { xml, heard } = await render({ url: '/a', ...entry });
      assert.deepStrictEqual(heard, [['value-dropped', at]]);
      assert.strictEqual(count(xml, '<url>'), 1);
      assert.strictEqual(count(xml, '<video:video>'), 'video' in entry ? 1 : 0);
      const tag = path.replace(/^video\./, 'video:').replace(/\[\d\]$/, '');
      assert.strictEqual(count(xml, `<${tag}`), tag === 'video:tag' ? 2 : 0);
    });
  }

  for (const [kind, whole, required] of [
    ['video', video, ['thumbnail_loc', 'title', 'description']],
    ['news', news, ['publication', 'publication_date', 'title']],
  ] as const) {
    for (const key of required) {
      it(`takes the whole ${kind} with it if it is the ${key}`, async () => {
        for (const value of [undefined, null, '', '\u0000', 7]) {
          const { xml, heard } = await render({
            url: '/a',
            [kind]: { ...whole, [key]: value },
          });
          const at = kind === 'video' ? 'video[0]' : 'news';
          assert.deepStrictEqual(heard, [['value-dropped', at]]);
          assert.doesNotMatch(xml, new RegExp(`<${kind}:`));
          assert.strictEqual(count(xml, '<url>'), 1);
        }
      });
    }
  }

  it('takes the whole news entry with it if it is part of the publication', async () => {
    for (const publication of [{ name: 'N' }, { language: 'en' }, 'N']) {
      const { xml, heard } = await render({
        url: '/a',
        news: {
          ...news,
          publication: publication as unknown as News['publication'],
        },
      });
      assert.deepStrictEqual(heard, [['value-dropped', 'news']]);
      assert.doesNotMatch(xml, /<news:/);
    }
  });

  it('leaves the other videos, images and links', async () => {
    const { xml, heard } = await render({
      url: '/a',
      img: [{}, '/i.jpg', null],
      video: [{ ...video, title: '' }, video, 'v.mp4'],
      links: [
        { url: '/a' },
        { lang: 'de', url: '/de' },
        { lang: '', url: '/b' },
      ],
    } as unknown as SitemapUrl);
    assert.deepStrictEqual(heard, [
      ['value-dropped', 'img[0]'],
      ['value-dropped', 'img[2]'],
      ['value-dropped', 'video[0]'],
      ['value-dropped', 'video[2]'],
      ['value-dropped', 'links[0]'],
      ['value-dropped', 'links[2]'],
    ]);
    assert.strictEqual(count(xml, '<image:image>'), 1);
    assert.strictEqual(count(xml, '<video:video>'), 1);
    assert.strictEqual(count(xml, '<xhtml:link '), 1);
  });

  it('is reported if it is a field that v10 had', async () => {
    const { xml, heard } = await render({
      url: '/a',
      ampLink: '/amp',
      img: { url: '/i.jpg', caption: 'c', title: null },
      video: { ...video, price: '1', 'uploader:info': '/u' },
      news: { ...news, genres: 'Blog' },
      id: 7,
    } as SitemapUrl);
    assert.deepStrictEqual(heard, [
      ['unsupported', 'img[0].caption'],
      ['unsupported', 'video[0].price'],
      ['unsupported', 'video[0].uploader:info'],
      ['unsupported', 'news.genres'],
      ['unsupported', 'ampLink'],
    ]);
    assert.doesNotMatch(xml, /caption|price|info=|genres|\/amp/);
  });

  it('names what replaces it, if something does', async () => {
    const { issues } = await render({
      url: '/a',
      lastmodISO: '2026-12-01',
      lastmodfile: 'a.md',
      expires: '2026-12-01',
      video: { ...video, 'uploader:info': '/u' },
      links: [{ hreflang: 'de', url: '/de' }, { url: '/fr' }],
    } as unknown as SitemapUrl);
    assert.deepStrictEqual(
      Object.fromEntries(issues.map(({ path, message }) => [path, message])),
      {
        'video[0].uploader:info':
          'is no longer supported. Use uploader: { name, info }',
        'links[0]': 'has no usable lang or media. Use lang, not hreflang',
        'links[1]': 'has no usable lang or media',
        expires: 'is no longer supported',
        lastmodISO: 'is no longer supported. Use lastmod',
        lastmodfile:
          'is no longer supported. Use lastmod, with the mtime of the file',
      }
    );
  });

  it('is written as a decimal if it is a very small number', async () => {
    const { xml } = await render({ url: '/a', priority: 1e-7 });
    assert.match(xml, /<priority>0\.0000001<\/priority>/);
  });
});

describe('a value that a search engine may object to', () => {
  for (const [name, entry, path] of [
    [
      'a title over 100 characters',
      { video: { ...video, title: '😀'.repeat(101) } },
      'video[0].title',
    ],
    [
      'a description over 2,048 characters',
      { video: { ...video, description: 'x'.repeat(2049) } },
      'video[0].description',
    ],
    [
      'a video without a file or player',
      { video: { ...video, content_loc: undefined } },
      'video[0]',
    ],
    [
      'more than 32 tags',
      { video: { ...video, tag: Array(33).fill('t') } },
      'video[0].tag',
    ],
    ['more than 1,000 images', { img: Array(1001).fill('/i.jpg') }, 'img'],
    [
      'news older than two days',
      { news: { ...news, publication_date: new Date(Date.now() - 2.1 * DAY) } },
      'news.publication_date',
    ],
  ] as [string, Partial<SitemapUrl>, string][]) {
    it(`is written with a warning: ${name}`, async () => {
      const { xml, heard } = await render({ url: '/a', ...entry });
      assert.deepStrictEqual(heard, [['warning', path]]);
      const [tag, times] =
        'img' in entry
          ? ['<image:image>', 1001]
          : ['news' in entry ? '<news:news>' : '<video:video>', 1];
      assert.strictEqual(count(xml, String(tag)), times);
      if (path.endsWith('tag'))
        assert.strictEqual(count(xml, '<video:tag>'), 33);
      if (path.endsWith('title')) assert.ok(xml.includes('😀'.repeat(101)));
    });
  }

  it('starts past the limit', async () => {
    const day = new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10);
    const { heard } = await render({
      url: '/a',
      img: Array(1000).fill('/i.jpg'),
      video: {
        ...video,
        title: '😀'.repeat(100),
        description: 'x'.repeat(2048),
        tag: Array(32).fill('t'),
      },
      news: { ...news, publication_date: day },
    });
    assert.deepStrictEqual(heard, []);
  });

  it('includes more than 1,000 news entries, reported once', async () => {
    const run = async (size: number): Promise<unknown[]> => {
      const heard: unknown[] = [];
      const xml = await renderSitemap({
        hostname,
        entries: Array.from({ length: size }, (_, i) => ({
          url: `/${i}`,
          news,
        })),
        onIssue: ({ effect, path, url }) => {
          heard.push([effect, path, url]);
        },
      });
      assert.strictEqual(count(xml, '<news:news>'), size);
      return heard;
    };
    assert.deepStrictEqual(await run(1000), []);
    assert.deepStrictEqual(await run(1002), [['warning', 'news', '/1000']]);
  });
});
