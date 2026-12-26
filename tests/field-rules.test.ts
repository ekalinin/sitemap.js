import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  EnumAllowDeny,
  ErrorLevel,
  LIMITS,
  SitemapStream,
  XMLToSitemapItemStream,
  normalizeURL,
  streamToPromise,
  validateSMIOptions,
  type SitemapItem,
  type SitemapItemLoose,
  type VideoItemLoose,
} from '../dist/index.js';
import {
  IMAGE_FIELDS,
  NEWS_FIELDS,
  PUBLICATION_FIELDS,
  VIDEO_FIELDS,
} from '../dist/lib/item-fields.js';

const url = 'https://example.com/';
const video = { thumbnail_loc: url, title: 'title', description: 'text' };
const news = {
  publication: { name: 'name', language: 'en' },
  publication_date: '2024-01-02',
  title: 'title',
};
const withVideo = (extra: Partial<VideoItemLoose>): SitemapItemLoose => ({
  url,
  video: { ...video, ...extra },
});

async function write(
  item: SitemapItemLoose,
  level = ErrorLevel.THROW
): Promise<string> {
  const stream = new SitemapStream({ level, logger: false });
  stream.end(item);
  return (await streamToPromise(stream)).toString();
}

async function parse(
  xml: string,
  level = ErrorLevel.THROW
): Promise<{ item: SitemapItem; errors: string[] }> {
  const parser = new XMLToSitemapItemStream({ level, logger: false });
  const [item] = await Readable.from([xml]).compose(parser).toArray();
  return { item, errors: parser.errors.map(({ message }) => message) };
}

const urlWith = (inner: string): string =>
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${url}</loc>${inner}</url></urlset>`;

const withNamespaces = (inner: string): string =>
  urlWith(inner).replace(
    '<urlset',
    '<urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"'
  );

describe('video duration', () => {
  it('keeps 0, the shortest duration that the validator accepts', async () => {
    const xml = await write(withVideo({ duration: LIMITS.MIN_VIDEO_DURATION }));
    assert.match(xml, /<video:duration>0<\/video:duration>/);
    const { item } = await parse(xml);
    assert.strictEqual(item.video[0].duration, 0);
    assert.strictEqual(await write(item), xml);
  });

  it('still leaves out a duration with no number', async () => {
    for (const duration of [undefined, null, NaN, '', false]) {
      const item = withVideo({ duration: duration as number });
      assert.doesNotMatch(
        await write(item, ErrorLevel.SILENT),
        /duration/,
        String(duration)
      );
    }
  });
});

describe('video rating', () => {
  it('fails if it is null, so that the text "null" is not written', async () => {
    await assert.rejects(
      write(
        withVideo({ rating: null as unknown as number }),
        ErrorLevel.SILENT
      ),
      TypeError
    );
  });
});

describe('news', () => {
  it('is parsed when a nested </url> comes before its text', async () => {
    const parser = new XMLToSitemapItemStream({ logger: false });
    const items: SitemapItem[] = await Readable.from([
      urlWith(
        '<news:news xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"><news:title><url></url>late</news:title></news:news>'
      ),
    ])
      .compose(parser)
      .toArray();
    assert.ok(items.some(({ news }) => news?.title === 'late'));
  });
});

describe('expires', () => {
  it('is parsed in the form that the writer gives it', async () => {
    for (const [text, expires] of [
      ['2024', '2024-01-01T00:00:00.000Z'],
      ['2024-01-02', '2024-01-02T00:00:00.000Z'],
      ['2024-01-02T03:04:05+08:00', '2024-01-01T19:04:05.000Z'],
      ['2024-01-02T03:04:05.678Z', '2024-01-02T03:04:05.678Z'],
      ['9999-12-31T23:59:59-08:00', '9999-12-31T23:59:59-08:00'],
    ]) {
      const { item } = await parse(urlWith(`<expires>${text}</expires>`));
      assert.strictEqual(item.expires, expires, text);
      assert.deepStrictEqual((await parse(await write(item))).item, item);
    }
  });

  it('is left out, with a warning, if it is not a date that can be written', async () => {
    for (const text of ['tomorrow', '2024-13-45']) {
      const { item, errors } = await parse(
        urlWith(`<expires>${text}</expires>`),
        ErrorLevel.WARN
      );
      assert.ok(!('expires' in item), text);
      assert.deepStrictEqual(errors, [
        `Invalid expires date format "${text}" - expected ISO 8601 format`,
      ]);
      await write(item);
    }
  });
});

describe('player_loc:allow_embed', () => {
  it('takes a boolean, like the other yes/no fields', async () => {
    for (const [value, text] of [
      [true, 'yes'],
      [false, 'no'],
    ] as const) {
      const item = Object.freeze(
        withVideo({ player_loc: url, 'player_loc:allow_embed': value })
      );
      Object.freeze(item.video);
      const xml = await write(item);
      assert.match(xml, new RegExp(`<video:player_loc allow_embed="${text}">`));
      const parsed = (await parse(xml)).item;
      assert.strictEqual(parsed.video[0]['player_loc:allow_embed'], text);
    }
  });
});

describe('size limits', () => {
  const characters = Object.entries(LIMITS)
    .filter(([name]) => name.endsWith('_LENGTH'))
    .map(([, max]) => max as number);
  const many = <T>(length: number, entry: T): T[] => Array(length).fill(entry);

  const itemWith: Record<
    string,
    (key: string, value: string) => SitemapItemLoose
  > = {
    video: (key, value) => withVideo({ [key]: value }),
    image: (key, value) => ({ url, img: { url, [key]: value } }),
    news: (key, value) => ({ url, news: { ...news, [key]: value } }),
    publication: (key, value) => ({
      url,
      news: { ...news, publication: { ...news.publication, [key]: value } },
    }),
  };
  const fields = [
    ...VIDEO_FIELDS,
    ...IMAGE_FIELDS,
    ...PUBLICATION_FIELDS,
    ...NEWS_FIELDS,
  ];

  for (const { part, key, tag, read } of fields) {
    it(`${tag} is rejected at each length that the parser drops or cuts`, () => {
      for (const max of characters) {
        const text = 'x'.repeat(max + 1);
        let tooLong = text.length > LIMITS.MAX_PARSER_CHAR_DATA_LENGTH;
        read(text, (message) => {
          tooLong ||= message.includes('exceeds max length');
        });
        if (!tooLong) continue;
        const item = itemWith[part](
          key,
          key === 'url' ? url.padEnd(text.length, 'x') : text
        );
        assert.throws(
          () => validateSMIOptions(normalizeURL(item), ErrorLevel.THROW),
          `${text.length} characters`
        );
      }
    });
  }

  it('are the same for the validator and the parser', async () => {
    const { image, news: newsWith, publication, video: video_ } = itemWith;
    const text = (n: number): string => 'x'.repeat(n);
    const { MAX_PARSER_CHAR_DATA_LENGTH: anyElement } = LIMITS;
    const cases: [string, number, (size: number) => SitemapItemLoose][] = [
      ['news:title', 200, (n) => newsWith('title', text(n))],
      ['news:name', 256, (n) => publication('name', text(n))],
      ['image:caption', 512, (n) => image('caption', text(n))],
      ['image:title', 512, (n) => image('title', text(n))],
      ['image:geo_location', anyElement, (n) => image('geoLocation', text(n))],
      ['video:uploader', anyElement, (n) => video_('uploader', text(n))],
      ['video:tag', anyElement, (n) => withVideo({ tag: ['a', text(n)] })],
      ['news:keywords', anyElement, (n) => newsWith('keywords', text(n))],
      ['img', 1000, (n) => ({ url, img: many(n, { url }) })],
      ['video', 100, (n) => ({ url, video: many(n, video) })],
      ['links', 100, (n) => ({ url, links: many(n, { url, lang: 'en' }) })],
    ];
    for (const [field, max, make] of cases) {
      const { item } = await parse(await write(make(max)));
      assert.strictEqual(await write(item), await write(make(max)), field);

      const unit = /^\w+$/.test(field) ? 'entries' : 'characters';
      await assert.rejects(write(make(max + 1)), {
        name: 'InvalidFieldSize',
        message: `${url}: ${field} has ${max + 1} ${unit}, but the limit is ${max}`,
      });
      const xml = await write(make(max + 1), ErrorLevel.WARN);
      await assert.rejects(parse(xml), /exceeds max length|has too many/);
    }
  });

  it('do not count white space that the parser trims', async () => {
    const title = 'x'.repeat(LIMITS.MAX_NEWS_TITLE_LENGTH);
    const { item } = await parse(
      await write({ url, news: { ...news, title: ` ${title}\n` } })
    );
    assert.strictEqual(item.news?.title, title);
  });

  it('count white space where the parser cannot trim it in time', async () => {
    const caption = 'x'.padEnd(LIMITS.MAX_PARSER_CHAR_DATA_LENGTH + 1);
    await assert.rejects(write({ url, img: { url, caption } }), {
      message: `${url}: image:caption has 65537 characters, but the limit is 65536`,
    });
  });

  it('do not apply to attributes or to fields that are not written', async () => {
    const long = 'x'.repeat(LIMITS.MAX_PARSER_CHAR_DATA_LENGTH + 1);
    await write(
      withVideo({
        uploader: 'u',
        'uploader:info': long,
        transcript: long,
      } as Partial<VideoItemLoose>)
    );
  });
});

describe('values that the schemas allow', () => {
  it('count characters, not UTF-16 units', async () => {
    const title = '😀'.repeat(LIMITS.MAX_VIDEO_TITLE_LENGTH);
    const caption = '😀'.repeat(LIMITS.MAX_IMAGE_CAPTION_LENGTH);
    const newsTitle = '😀'.repeat(LIMITS.MAX_NEWS_TITLE_LENGTH);
    const item = {
      ...withVideo({ title }),
      img: { url, caption },
      news: { ...news, title: newsTitle },
    };
    const { item: parsed, errors } = await parse(await write(item));
    assert.deepStrictEqual(errors, []);
    assert.strictEqual(parsed.video[0].title, title);
    assert.strictEqual(parsed.img[0].caption, caption);
    assert.strictEqual(parsed.news?.title, newsTitle);
    await assert.rejects(write(withVideo({ title: `${title}😀` })), {
      name: 'InvalidVideoTitle',
      message: `${url}: video title is too long 101 vs 100 character limit`,
    });
  });

  it('accept stock tickers in any script', async () => {
    const stock_tickers = 'TYO:トヨタ, NASDAQ:AMAT';
    const xml = await write({ url, news: { ...news, stock_tickers } });
    assert.strictEqual(
      (await parse(xml)).item.news?.stock_tickers,
      stock_tickers
    );

    await assert.rejects(
      write({ url, news: { ...news, stock_tickers: 'TYO:ト-ヨタ' } }),
      { name: 'InvalidAttrValue' }
    );

    await assert.rejects(
      write({ url, news: { ...news, stock_tickers: 'A_B:C' } }),
      { name: 'InvalidAttrValue' }
    );
  });

  it('write and read an empty price, platform, and restriction', async () => {
    const extra: Partial<VideoItemLoose> = {
      price: '',
      'price:type': 'rent',
      platform: '',
      'platform:relationship': EnumAllowDeny.ALLOW,
      restriction: '',
      'restriction:relationship': EnumAllowDeny.DENY,
    };
    const xml = await write(withVideo(extra));
    assert.match(xml, /<video:price type="rent"><\/video:price>/);
    assert.match(
      xml,
      /<video:platform relationship="allow"><\/video:platform>/
    );

    assert.match(
      xml,
      /<video:restriction relationship="deny"><\/video:restriction>/
    );
    const { item } = await parse(xml);
    assert.deepStrictEqual(
      Object.fromEntries(
        Object.keys(extra).map((k) => [
          k,
          item.video[0][k as keyof typeof extra],
        ])
      ),
      extra
    );
    assert.strictEqual(await write(item), xml);
  });

  it('leave out an empty price, platform, or restriction with an invalid attribute', async () => {
    for (const extra of [
      { price: '', 'price:type': 'own' },
      { price: '', 'price:currency': 'usd' },
      { price: '', 'price:resolution': '4K' },
      { price: '', 'price:type': 'rent', 'price:currency': 'usd' },
      { platform: '', 'platform:relationship': 'maybe' },
      { restriction: '', 'restriction:relationship': 'maybe' },
    ]) {
      const item = withVideo(extra as unknown as Partial<VideoItemLoose>);
      assert.doesNotMatch(
        await write(item, ErrorLevel.WARN),
        /<video:(price|platform|restriction)/,
        JSON.stringify(extra)
      );
    }
  });

  it('leave out an empty price, platform, or restriction without attributes', async () => {
    const empty = { price: '', platform: '', restriction: '' };
    assert.doesNotMatch(
      await write(withVideo(empty), ErrorLevel.WARN),
      /<video:(price|platform|restriction)/
    );

    const { item } = await parse(
      withNamespaces(
        `<video:video><video:thumbnail_loc>${url}</video:thumbnail_loc><video:title>t</video:title><video:description>d</video:description><video:price/><video:platform/><video:restriction/></video:video>`
      )
    );
    assert.doesNotMatch(
      await write(item),
      /<video:(price|platform|restriction)/
    );
  });

  it('keep the text of a price if an empty one follows', async () => {
    const { item } = await parse(
      withNamespaces(
        '<video:video><video:price currency="USD">1.99</video:price><video:price type="rent"/></video:video>'
      )
    );
    assert.strictEqual(item.video[0].price, '1.99');
  });

  it('do not stop the stream for values of another type', async () => {
    for (const extra of [
      { price: null },
      { price: null, 'price:type': 'rent' },
      { price: 0 },
      { price: '', 'price:type': 'rent', 'price:currency': null },
      { price: '', 'price:type': 'rent', 'price:currency': 7 },
      { platform: '', 'platform:relationship': null },
      { platform: '', 'platform:relationship': true },
      { restriction: '', 'restriction:relationship': {} },
      { platform: null },
      { restriction: null },
      { category: null },
      { category: 7 },
      { title: 7 },
      { description: 7 },
    ]) {
      const item = withVideo(extra as unknown as Partial<VideoItemLoose>);
      assert.match(
        await write(item, ErrorLevel.WARN),
        /<\/video:video>/,
        JSON.stringify(extra)
      );
    }
  });

  it('cut a caption between characters', async () => {
    const { item } = await parse(
      withNamespaces(
        `<image:image><image:loc>${url}</image:loc><image:caption>${'😀'.repeat(600)}</image:caption></image:image>`
      ),
      ErrorLevel.SILENT
    );
    assert.strictEqual(
      item.img[0].caption,
      '😀'.repeat(LIMITS.MAX_IMAGE_CAPTION_LENGTH)
    );
  });

  it('count the characters of text in several pieces', async () => {
    const max = LIMITS.MAX_VIDEO_DESCRIPTION_LENGTH;
    const description = (pieces: string[]) =>
      `<video:description>${pieces.join('<video:live/>')}</video:description>`;
    const { item, errors } = await parse(
      withNamespaces(
        [
          ['😀'.repeat(max - 2), '😀', '😀', 'b', '😀'],
          ['😀'.repeat(max - 1), 'c', 'd'],
        ]
          .map((pieces) => `<video:video>${description(pieces)}</video:video>`)
          .join('')
      ),
      ErrorLevel.WARN
    );
    assert.deepStrictEqual(
      item.video.map((video) => video.description),
      ['😀'.repeat(max), `${'😀'.repeat(max - 1)}c`]
    );
    assert.strictEqual(errors.length, 3);
  });

  it('count each title in several pieces by itself', async () => {
    const titles = [
      ['😀'.repeat(40), '😀'.repeat(60)],
      ['😀'.repeat(50), 'x'.repeat(51)],
      ['a'.repeat(100), 'b'],
    ];
    const { item, errors } = await parse(
      withNamespaces(
        titles
          .map(
            (pieces) =>
              `<video:video><video:title>${pieces.join('<video:live/>')}</video:title></video:video>`
          )
          .join('')
      ),
      ErrorLevel.WARN
    );
    assert.deepStrictEqual(
      item.video.map((video) => video.title),
      ['😀'.repeat(100), '😀'.repeat(50), 'a'.repeat(100)]
    );
    assert.strictEqual(errors.length, 2);
  });

  it('count the characters of a description and a category', async () => {
    const fields = [
      ['description', LIMITS.MAX_VIDEO_DESCRIPTION_LENGTH],
      ['category', LIMITS.MAX_VIDEO_CATEGORY_LENGTH],
    ] as const;
    for (const [field, max] of fields) {
      await write(withVideo({ [field]: '😀'.repeat(max) }));
      await assert.rejects(
        write(withVideo({ [field]: '😀'.repeat(max + 1) })),
        new RegExp(` ${max + 1}\\b`)
      );
    }
  });

  it('do not allow more than five stock tickers', async () => {
    const tickers = (count: number) =>
      Array(count).fill('TYO:トヨタ').join(', ');
    await write({ url, news: { ...news, stock_tickers: tickers(5) } });
    await assert.rejects(
      write({ url, news: { ...news, stock_tickers: tickers(6) } }),
      { name: 'InvalidAttrValue' }
    );
  });
});
