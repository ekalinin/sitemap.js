import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getLinkHreflang,
  validateSMIOptions,
  isValidPriority,
  isValidVideoDuration,
  isValidVideoRating,
  isValidVideoViewCount,
  isValidISODate,
  isValidYesNo,
} from '../dist/lib/validation.js';
import {
  ErrorLevel,
  InvalidPathError,
  validatePath,
  type LinkItem,
  type SitemapItem,
} from '../dist/index.js';

const nonFinite = [NaN, Infinity, -Infinity];

describe('value guards', () => {
  it('isValidPriority accepts 0 through 1 inclusive', () => {
    for (const ok of [0, 0.5, 1])
      assert.equal(isValidPriority(ok), true, `${ok}`);
    for (const bad of [-0.1, 1.1, ...nonFinite])
      assert.equal(isValidPriority(bad), false, `${bad}`);
  });

  it('isValidPriority rejects non-numbers instead of coercing them', () => {
    for (const bad of ['0.5', '', null, undefined, true])
      assert.equal(isValidPriority(bad), false, String(bad));
  });
});

describe('getLinkHreflang', () => {
  it('returns lang, else hreflang, when it is a non-empty string', () => {
    assert.equal(getLinkHreflang({ url: 'u', lang: 'en' }), 'en');
    assert.equal(
      getLinkHreflang({ url: 'u', lang: '', hreflang: 'en-us' }),
      'en-us'
    );
  });

  it('returns undefined for a missing, empty or non-string value', () => {
    for (const lang of [undefined, '', 5, false, null])
      assert.equal(
        getLinkHreflang({ url: 'u', lang } as unknown as LinkItem),
        undefined,
        String(lang)
      );
  });
});

describe('validatePath', () => {
  const nonEmpty = /dir must be a non-empty string/;
  const traversal = /dir contains path traversal sequence/;
  for (const [kind, paths, message] of [
    ['an empty or non-string path', ['', undefined, null, 42], nonEmpty],
    ['an absolute path', ['/', '/tmp/a'], /dir must be a relative path/],
    ['..', ['..', '../a', 'a/..', 'a/../b', 'a\\..\\b', 'v1..2'], traversal],
    ['a null byte', ['\0', 'a\0b'], /dir contains null byte character/],
  ] as const) {
    it(`rejects ${kind}`, () => {
      for (const path of paths) {
        assert.throws(
          () => validatePath(path as string, 'dir'),
          (err) => err instanceof InvalidPathError && message.test(err.message),
          JSON.stringify(path)
        );
      }
    });
  }

  it('accepts a relative path', () => {
    for (const path of ['.', './', 'a', './a/b c', '.hidden/a.b']) {
      validatePath(path, 'dir');
    }
  });
});

describe('validateSMIOptions', () => {
  const item = (extra: Partial<SitemapItem>): SitemapItem => ({
    url: 'https://example.com/',
    img: [],
    video: [],
    links: [],
    ...extra,
  });
  const reported = (conf: SitemapItem): string[] => {
    const names: string[] = [];
    validateSMIOptions(conf, ErrorLevel.WARN, (err) => names.push(err.name));
    return names;
  };

  it('reports a NaN or non-numeric priority, and accepts 0', () => {
    for (const priority of [NaN, 'high', ''])
      assert.deepEqual(
        reported(item({ priority: priority as number })),
        ['PriorityInvalidError'],
        String(priority)
      );
    assert.deepEqual(reported(item({ priority: 0 })), []);
  });

  it('reports an alternate link with no lang or hreflang', () => {
    assert.deepEqual(
      reported(item({ links: [{ url: 'u' } as unknown as LinkItem] })),
      ['InvalidLinkHreflang']
    );
    assert.deepEqual(reported(item({ links: [{ url: 'u', lang: 'en' }] })), []);
  });

  const video = (extra: object): Partial<SitemapItem> => ({
    video: [
      {
        title: 't',
        description: 'd',
        thumbnail_loc: 'https://example.com/t.jpg',
        content_loc: 'https://example.com/v.mp4',
        tag: [],
        ...extra,
      },
    ],
  });
  const news = (publication_date: string): Partial<SitemapItem> => ({
    news: {
      publication: { name: 'n', language: 'en' },
      publication_date,
      title: 't',
    },
  });
  const link = (hreflang: string): Partial<SitemapItem> => ({
    links: [{ url: 'https://example.com/en', lang: '', hreflang }],
  });
  const page = (length: number): Partial<SitemapItem> => ({
    url: 'http://a.co/'.padEnd(length, 'x'),
  });

  it('reports each value that the sitemap schemas reject, once', () => {
    const cases: [Partial<SitemapItem>, string][] = [
      [video({ duration: 1.5 }), 'InvalidVideoDuration'],
      [video({ view_count: 1.5 }), 'InvalidVideoViewCount'],
      [video({ view_count: 1e21 }), 'InvalidVideoViewCount'],
      [video({ publication_date: 'yesterday' }), 'InvalidDate'],
      [video({ expiration_date: 'yesterday' }), 'InvalidDate'],
      [video({ expiration_date: '2026-02-30' }), 'InvalidDate'],
      [news('yesterday'), 'InvalidDate'],
      // A number is written as an empty element
      [video({ publication_date: 2026 }), 'InvalidDate'],
      [video({ expiration_date: 2026 }), 'InvalidDate'],
      ...[
        '2026-00-01',
        '2026-13-01',
        '2026-01-00',
        '2026-04-31',
        '2026-02-29',
        '2026-12-01T25:00:00Z',
        '2026-12-01T10:60:00Z',
        '2026-12-01T10:20:00+24:00',
        '2026-12-01T10:20:00+10:60',
      ].map((date): [Partial<SitemapItem>, string] => [
        news(date),
        'InvalidDate',
      ]),
      [news('2026-02-30'), 'InvalidDate'],
      [video({ platform: 'web' }), 'InvalidVideoPlatformRelationship'],
      [link('en_US'), 'InvalidLinkHreflang'],
      [link('en-'), 'InvalidLinkHreflang'],
      [
        {
          links: [
            { url: 'https://example.com/en', lang: 'en_US', media: 'print' },
          ],
        },
        'InvalidLinkHreflang',
      ],
      [{ url: 'ftp://a.com/x' }, 'InvalidURLError'],
      [{ url: 'http://a.co' }, 'InvalidURLError'],
      [page(2049), 'InvalidURLError'],
      // 2,048 characters, but 2,053 once é is escaped as %C3%A9
      [{ url: page(2047).url + 'é' }, 'InvalidURLError'],
    ];
    for (const [extra, name] of cases) {
      const shown = JSON.stringify(extra).slice(0, 200);
      assert.deepEqual(reported(item(extra)), [name], shown);
      assert.throws(
        () => validateSMIOptions(item(extra), ErrorLevel.THROW),
        { name },
        shown
      );

      validateSMIOptions(item(extra), ErrorLevel.SILENT, () =>
        assert.fail(`checked at SILENT: ${shown}`)
      );
    }
  });

  it('accepts valid values, and dates in every W3C form', () => {
    const dates = [
      '2026',
      '2026-12',
      '2026-12-01',
      '2026-12-01T10:20Z',
      '2024-02-29',
      '2026-12-31T23:59:59.123+14:00',
      '9999-12-31T23:59:59-08:00',
    ];
    const cases = [
      ...dates.map(news),
      ...dates.map((date) =>
        video({ publication_date: date, expiration_date: date })
      ),
      ...['x-default', 'en-GB', 'zh-Hant-TW', 'es-419'].map(link),
      video({ duration: 0, view_count: 0 }),
      video({ duration: 28800, view_count: 1e20 }),
      video({ platform: 'web', 'platform:relationship': 'deny' }),
      video({ duration: null }),
      video({ duration: '' }),
      page(12),
      page(2048),
      { url: page(2042).url + 'é' },
    ];
    for (const extra of cases) {
      assert.deepEqual(
        reported(item(extra)),
        [],
        JSON.stringify(extra).slice(0, 200)
      );
    }
  });

  it('ignores links that are not an array', () => {
    assert.deepEqual(
      reported(
        item({ links: { url: 'u', lang: 'en' } as unknown as LinkItem[] })
      ),
      []
    );
  });
});

describe('remaining value guards', () => {
  it('isValidVideoDuration accepts 0 through 28800 seconds', () => {
    for (const ok of [0, 600, 28800])
      assert.equal(isValidVideoDuration(ok), true, `${ok}`);
    for (const bad of [-1, 28801, ...nonFinite])
      assert.equal(isValidVideoDuration(bad), false, `${bad}`);
  });

  it('isValidVideoRating accepts 0 through 5 inclusive', () => {
    for (const ok of [0, 4.2, 5])
      assert.equal(isValidVideoRating(ok), true, `${ok}`);
    for (const bad of [-0.1, 5.1, ...nonFinite])
      assert.equal(isValidVideoRating(bad), false, `${bad}`);
  });

  it('isValidYesNo accepts only a whole yes or no', () => {
    for (const ok of ['yes', 'Yes', 'YES', 'no', 'No', 'NO'])
      assert.equal(isValidYesNo(ok), true, ok);
    for (const bad of ['NOPE', 'maybe-yes', 'yesno', 'YESterday', 'piano', ''])
      assert.equal(isValidYesNo(bad), false, bad);
  });

  it('isValidVideoViewCount accepts finite non-negative counts', () => {
    for (const ok of [0, 1, 10_000_000_000])
      assert.equal(isValidVideoViewCount(ok), true, `${ok}`);
    for (const bad of [-1, ...nonFinite])
      assert.equal(isValidVideoViewCount(bad), false, `${bad}`);
  });

  it('isValidISODate accepts W3C date and datetime forms', () => {
    for (const ok of [
      '1997',
      '1997-07',
      '1997-07-16',
      '1997-07-16T19:20+01:00',
      '1997-07-16T19:20-05:00',
      '1997-07-16T19:20:30+01:00',
      '1997-07-16T19:20:30.45+01:00',
      '2024-01-15T10:30:00Z',
      '2024-01-15T10:30:00.1Z',
      '2024-01-15T10:30:00.123+02:00',
      '2024-01-15T10:30:00.123456+02:00',
      '2024-01-15T10:30:00.123456789Z',
      '2024-01-15T10:30:00',
      '2024-01-15T10:30:00.123',
    ])
      assert.equal(isValidISODate(ok), true, ok);
    for (const bad of [
      '',
      '15/01/2024',
      '2024-01-15 10:30:00',
      '2024-01-15T10:30:00.',
      '2024-01-15T10:30:00+0200',
      'not-a-date',
    ])
      assert.equal(isValidISODate(bad), false, bad);
  });

  it('isValidISODate rejects dates that do not exist in the forms it used to reject', () => {
    for (const bad of [
      '2030-00',
      '2030-13',
      '2030-02-30T10:00Z',
      '2030-01-01T25:00Z',
      '2030-01-01T10:61Z',
      '2030-01-01T10:00+99:00',
      '2030-01-01T10:00:61.5Z',
    ])
      assert.equal(isValidISODate(bad), false, bad);
    assert.equal(isValidISODate('2028-02-29T10:00Z'), true);
  });

  it('isValidISODate still accepts the impossible dates that it always has', () => {
    for (const ok of ['2030-13-45', '2030-02-30', '2030-02-30T10:00:00Z'])
      assert.equal(isValidISODate(ok), true, ok);
  });
});
