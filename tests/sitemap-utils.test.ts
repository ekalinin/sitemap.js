import { describe, it, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  EnumYesNo,
  EnumAllowDeny,
  ErrorLevel,
  EnumChangefreq,
  SitemapStream,
  type SitemapStreamOptions,
} from '../dist/index.js';
import * as testUtil from './util.ts';
import {
  lineSeparatedURLsToSitemapOptions,
  normalizeURL,
  mergeStreams,
  findUp,
  joinChunks,
  pipeSitemapToFile,
  ReadlineStream,
} from '../dist/lib/utils.js';
import {
  createReadStream,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateSMIOptions } from '../dist/lib/validation.js';
import MemoryStream from 'memorystream';
import { promisify } from 'node:util';
import { Gzip, gunzipSync } from 'node:zlib';
import { Duplex, Readable, Writable, finished } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { streamToPromise } from '../dist/lib/sitemap-stream.js';
import type { SitemapItem, SitemapItemLoose } from '../dist/lib/types.js';
const finishedP = promisify(finished);
const closedEarly = (input: Readable): Promise<void> =>
  assert.rejects(finishedP(input, { signal: AbortSignal.timeout(1000) }), {
    code: 'ERR_STREAM_PREMATURE_CLOSE',
  });
const execFileP = promisify(execFile);

const runScript = (code: string): Promise<{ stdout: string; stderr: string }> =>
  execFileP(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { createReadStream } from 'node:fs';
     import * as sitemap from ${JSON.stringify(import.meta.resolve('../dist/index.js'))};
     ${code}`,
    ],
    { timeout: 10000, killSignal: 'SIGKILL' }
  );

const rejectUpload = async (
  read: (req: Readable) => Readable
): Promise<number> => {
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- a rejection fails the test
  const server = createServer(async (req, res) => {
    for await (const item of read(req)) {
      assert.ok(item);
      break;
    }
    await sleep(10);
    res.writeHead(400).end();
  }).listen(0);
  try {
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    const { status } = await fetch(`http://localhost:${port}`, {
      method: 'POST',
      body: 'https://example.com/a\n'.repeat(5000),
    });
    return status;
  } finally {
    server.closeAllConnections();
    server.close();
  }
};

describe('utils', () => {
  let itemTemplate: SitemapItem;
  beforeEach(() => {
    itemTemplate = { url: '', video: [], img: [], links: [] };
  });

  describe('validateSMIOptions', () => {
    it('ignores errors if told to do so', () => {
      assert.doesNotThrow(() =>
        validateSMIOptions({} as SitemapItem, ErrorLevel.SILENT)
      );
    });

    it('throws when no config is passed', () => {
      assert.throws(
        function () {
          // @ts-expect-error testing bad option
          validateSMIOptions(undefined, ErrorLevel.THROW);
        },
        { message: /SitemapItem requires a configuration/ }
      );
    });

    it('throws an error for url absence', () => {
      assert.throws(
        () => validateSMIOptions({} as SitemapItem, ErrorLevel.THROW),
        { message: /URL is required/ }
      );
    });

    it('sitemap: invalid changefreq error', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              url: 'https://example.com/',
              // @ts-expect-error testing bad option
              changefreq: 'allllways',
            },
            ErrorLevel.THROW
          ).toString();
        },
        { message: /changefreq "allllways" is invalid/ }
      );
    });

    it('sitemap: invalid priority error', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            { ...itemTemplate, url: 'https://example.com/', priority: 1.1 },
            ErrorLevel.THROW
          ).toString();
        },
        { message: /priority "1.1" must be a number between/ }
      );
    });

    describe('news', () => {
      let news: SitemapItem;
      beforeEach(() => {
        news = {
          ...itemTemplate,
          url: 'http://www.example.org/business/article55.html',
          news: {
            publication: { name: 'The Example Times', language: 'en' },
            genres: 'PressRelease, Blog',
            publication_date: '2008-12-23',
            title: 'Companies A, B in Merger Talks',
            keywords: 'business, merger, acquisition, A, B',
            stock_tickers: 'NASDAQ:A, NASDAQ:B',
          },
        };
      });

      it('will throw if you dont provide required attr publication', () => {
        assert.notStrictEqual(news.news, undefined);
        if (!news.news) {
          throw new Error('news.news is undefined');
        }
        delete (news.news as Partial<typeof news.news>).publication;

        assert.throws(
          () => {
            validateSMIOptions(news, ErrorLevel.THROW);
          },
          {
            message:
              /must include publication, publication name, publication language, title, and publication_date for news/,
          }
        );
      });

      it('will throw if you dont provide required attr publication name', () => {
        assert.notStrictEqual(news.news, undefined);
        if (!news.news) {
          throw new Error('news.news is undefined');
        }
        assert.notStrictEqual(news.news.publication, undefined);
        if (!news.news.publication) {
          throw new Error('news.news.publication is undefined');
        }
        delete (news.news.publication as Partial<typeof news.news.publication>)
          .name;

        assert.throws(
          () => {
            validateSMIOptions(news, ErrorLevel.THROW);
          },
          {
            message:
              /must include publication, publication name, publication language, title, and publication_date for news/,
          }
        );
      });

      it('will throw if you dont provide required attr publication language', () => {
        assert.notStrictEqual(news.news, undefined);
        if (!news.news) {
          throw new Error('news.news is undefined');
        }
        assert.notStrictEqual(news.news.publication, undefined);
        if (!news.news.publication) {
          throw new Error('news.news.publication is undefined');
        }
        delete (news.news.publication as Partial<typeof news.news.publication>)
          .language;

        assert.throws(
          () => {
            validateSMIOptions(news, ErrorLevel.THROW);
          },
          {
            message:
              /must include publication, publication name, publication language, title, and publication_date for news/,
          }
        );
      });

      it('will throw if you dont provide required attr title', () => {
        assert.notStrictEqual(news.news, undefined);
        if (!news.news) {
          throw new Error('news.news is undefined');
        }
        delete (news.news as Partial<typeof news.news>).title;

        assert.throws(
          () => {
            validateSMIOptions(news, ErrorLevel.THROW);
          },
          {
            message:
              /must include publication, publication name, publication language, title, and publication_date for news/,
          }
        );
      });

      it('will throw if you dont provide required attr publication_date', () => {
        assert.notStrictEqual(news.news, undefined);
        if (!news.news) {
          throw new Error('news.news is undefined');
        }
        delete (news.news as Partial<typeof news.news>).publication_date;

        assert.throws(
          () => {
            validateSMIOptions(news, ErrorLevel.THROW);
          },
          {
            message:
              /must include publication, publication name, publication language, title, and publication_date for news/,
          }
        );
      });

      it('will throw if you provide an invalid value for access', () => {
        // @ts-expect-error testing bad option
        news.news.access = 'a';

        assert.throws(
          () => {
            validateSMIOptions(news, ErrorLevel.THROW);
          },
          {
            message:
              /News access "a" must be either Registration, Subscription or not be present/,
          }
        );
      });

      it('will not throw if everythign is valid', () => {
        news.news!.access = 'Registration';

        assert.doesNotThrow(() => {
          validateSMIOptions(news, ErrorLevel.THROW);
        });
      });
    });

    describe('video', () => {
      let testvideo: SitemapItem;
      beforeEach(() => {
        testvideo = {
          ...itemTemplate,
          url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
          video: [
            {
              id: 'http://example.com/url',
              title: "2008:E2 - Burnout Paradise: Millionaire's Club",
              description:
                "Jack gives us a walkthrough on getting the Millionaire's Club Achievement in Burnout Paradise.",
              player_loc:
                'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              'player_loc:autoplay': 'ap=1',
              restriction: 'IE GB US CA',
              'restriction:relationship': EnumAllowDeny.ALLOW,
              gallery_loc: 'https://roosterteeth.com/series/awhu',
              'gallery_loc:title': 'awhu series page',
              price: '1.99',
              'price:currency': 'EUR',
              'price:type': 'rent',
              'price:resolution': 'HD',
              platform: 'WEB',
              'platform:relationship': EnumAllowDeny.ALLOW,
              thumbnail_loc:
                'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
              duration: 174,
              publication_date: '2008-07-29T14:58:04.000Z',
              requires_subscription: EnumYesNo.yes,
              tag: [],
            },
          ],
        };
      });

      it('throws if a required attr is not provided', () => {
        assert.throws(
          () => {
            const test = Object.assign({}, testvideo);
            delete (test.video[0] as Partial<(typeof test.video)[0]>).title;
            validateSMIOptions(test, ErrorLevel.THROW);
          },
          {
            message:
              /must include thumbnail_loc, title and description fields for videos/,
          }
        );

        assert.throws(
          () => {
            const test = Object.assign({}, testvideo);
            // @ts-expect-error - Testing invalid video type
            test.video[0] = 'a';
            validateSMIOptions(test, ErrorLevel.THROW);
          },
          {
            message:
              /must include thumbnail_loc, title and description fields for videos/,
          }
        );

        assert.throws(
          () => {
            const test = Object.assign({}, testvideo);
            delete (test.video[0] as Partial<(typeof test.video)[0]>)
              .thumbnail_loc;
            validateSMIOptions(test, ErrorLevel.THROW);
          },
          {
            message:
              /must include thumbnail_loc, title and description fields for videos/,
          }
        );

        assert.throws(
          () => {
            const test = Object.assign({}, testvideo);
            delete (test.video[0] as Partial<(typeof test.video)[0]>)
              .description;
            validateSMIOptions(test, ErrorLevel.THROW);
          },
          {
            message:
              /must include thumbnail_loc, title and description fields for videos/,
          }
        );
      });
    });

    it('video duration', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description:
                    "Jack gives us a walkthrough on getting the Millionaire's Club Achievement in Burnout Paradise.",
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  duration: -1,
                  publication_date: '2008-07-29T14:58:04.000Z',
                  requires_subscription: EnumYesNo.yes,
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /must be an integer of seconds/ }
      );
    });

    describe('a video without content_loc and player_loc', () => {
      const item = (fields = {}) => ({
        url: 'https://example.com/',
        video: [
          {
            title: 'title',
            description: 'description',
            thumbnail_loc: 'https://example.com/t.jpg',
            ...fields,
          },
        ],
      });
      const warnings = async (options: SitemapStreamOptions, fields = {}) => {
        const logged: unknown[][] = [];
        const stream = new SitemapStream({
          logger: (...message) => logged.push(message),
          ...options,
        });
        stream.end(item(fields));
        const xml = (await streamToPromise(stream)).toString();
        assert.ok(xml.includes('<video:title>title</video:title>'));
        return logged;
      };

      it('is a warning at WARN and at THROW', async () => {
        for (const level of [ErrorLevel.WARN, ErrorLevel.THROW]) {
          const logged = await warnings({ level });
          assert.strictEqual(logged.length, 1);
          assert.deepStrictEqual(logged[0].slice(0, 2), [
            'warn',
            'MissingVideoLocation',
          ]);
        }
      });

      it('is not reported if one of them is set', async () => {
        const url = 'https://example.com/v';
        assert.deepStrictEqual(await warnings({}, { content_loc: url }), []);
        assert.deepStrictEqual(await warnings({}, { player_loc: url }), []);
      });

      it('is not reported at SILENT or with logger: false', async (t) => {
        const warn = t.mock.method(console, 'warn');
        assert.deepStrictEqual(
          await warnings({ level: ErrorLevel.SILENT }),
          []
        );
        await warnings({ logger: false });
        assert.strictEqual(warn.mock.callCount(), 0);
      });

      it('reaches a custom errorHandler with ErrorLevel.WARN', () => {
        const calls: [string, ErrorLevel][] = [];
        validateSMIOptions(
          normalizeURL(item()),
          ErrorLevel.THROW,
          (error, level) => calls.push([error.name, level])
        );

        assert.deepStrictEqual(calls, [
          ['MissingVideoLocation', ErrorLevel.WARN],
        ]);
      });
    });

    it('rejects non-finite video duration, rating and view_count', () => {
      const video = {
        title: 'title',
        description: 'description',
        thumbnail_loc: 'https://example.com/t.jpg',
        tag: [],
      };
      const cases: [Record<string, number>, RegExp][] = [
        [{ duration: NaN }, /must be an integer of seconds/],
        [{ rating: Infinity }, /must be between 0 and 5 inclusive/],
        [{ view_count: NaN }, /view count must be positive/],
      ];
      for (const [field, message] of cases) {
        assert.throws(
          () =>
            validateSMIOptions(
              {
                ...itemTemplate,
                url: 'https://example.com/',
                video: [{ ...video, ...field }],
              },
              ErrorLevel.THROW
            ),
          { message },
          JSON.stringify(field)
        );
      }
    });

    it('video description limit', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description:
                    'Lorem ipsum dolor sit amet, consectetuer adipiscing elit. Aenean commodo ligula eget dolor. Aenean massa. Cum sociis natoque penatibus et magnis dis parturient montes, nascetur ridiculus mus. Donec quam felis, ultricies nec, pellentesque eu, pretium quis, sem. Nulla consequat massa quis enim. Donec pede justo, fringilla vel, aliquet nec, vulputate eget, arcu. In enim justo, rhoncus ut, imperdiet a, venenatis vitae, justo. Nullam dictum felis eu pede mollis pretium. Integer tincidunt. Cras dapibus. Vivamus elementum semper nisi. Aenean vulputate eleifend tellus. Aenean leo ligula, porttitor eu, consequat vitae, eleifend ac, enim. Aliquam lorem ante, dapibus in, viverra quis, feugiat a, tellus. Phasellus viverra nulla ut metus varius laoreet. Quisque rutrum. Aenean imperdiet. Etiam ultricies nisi vel augue. Curabitur ullamcorper ultricies nisi. Nam eget dui. Etiam rhoncus. Maecenas tempus, tellus eget condimentum rhoncus, sem quam semper libero, sit amet adipiscing sem neque sed ipsum. Nam quam nunc, blandit vel, luctus pulvinar, hendrerit id, lorem. Maecenas nec odio et ante tincidunt tempus. Donec vitae sapien ut libero venenatis faucibus. Nullam quis ante. Etiam sit amet orci eget eros faucibus tincidunt. Duis leo. Sed fringilla mauris sit amet nibh. Donec sodales sagittis magna. Sed consequat, leo eget bibendum sodales, augue velit cursus nunc, quis gravida magna mi a libero. Fusce vulputate eleifend sapien. Vestibulum purus quam, scelerisque ut, mollis sed, nonummy id, metus. Nullam accumsan lorem in dui. Cras ultricies mi eu turpis hendrerit fringilla. Vestibulum ante ipsum primis in faucibus orci luctus et ultrices posuere cubilia Curae; In ac dui quis mi consectetuer lacinia. Nam pretium turpis et arcu. Duis arcu tortor, suscipit eget, imperdiet nec, imperdiet iaculis, ipsum. Sed aliquam ultrices mauris. Integer ante arcu, accumsan a, consectetuer eget, posuere ut, mauris. Praesent adipiscing. Phasellus ullamcorper ipsum rutrum nunc. Nunc nonummy metus. Vestibulum volutpat pretium libero. Cras id dui. Aenean ut eros et nisl sagittis vestibulum. Nullam nulla.',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  duration: 1,
                  publication_date: '2008-07-29T14:58:04.000Z',
                  requires_subscription: EnumYesNo.NO,
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /long 2100 vs limit of 2048/ }
      );
    });

    it('video title limit', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title:
                    "2008:E2 - Burnout Paradise: Millionaire's Clubconsectetuer adipiscing elit. Aenean commodo ligula eget dolor. Aenean massa. Cum sociis natoque penatibus et magnis dis parturient montes, nascetur ridiculus mus. Donec quam felis, ultricies nec, pellentesque eu, pretium quis, sem. Nulla consequat massa quis enim. Donec pede justo, fringilla vel, aliquet nec, vulputate eget, arcu. In enim justo, rhoncus ut, imperdiet a, venenatis vitae, justo. Nullam dictum felis eu pede mollis pretium. Integer tincidunt. Cras dapibus. Vivamus elementum semper nisi. Aenean vulputate eleifend tellus. Aenean leo ligula, porttitor eu, consequat vitae, eleifend ac, enim. Aliquam lorem ante, dapibus in, viverra quis, feugiat a, tellus. Phasellus viverra nulla ut metus varius laoreet. Quisque rutrum. Aenean imperdiet. Etiam ultricies nisi vel augue. Curabitur ullamcorper ultricies nisi. Nam eget dui. Etiam rhoncus. Maecenas tempus, tellus eget condimentum rhoncus, sem quam semper libero, sit amet adipiscing sem neque sed ipsum. Nam quam nunc, blandit vel, luctus pulvinar, hendrerit id, lorem. Maecenas nec odio et ante tincidunt tempus. Donec vitae sapien ut libero venenatis faucibus. Nullam quis ante. Etiam sit amet orci eget eros faucibus tincidunt. Duis leo. Sed fringilla mauris sit amet nibh. Donec sodales sagittis magna. Sed consequat, leo eget bibendum sodales, augue velit cursus nunc, quis gravida magna mi a libero. Fusce vulputate eleifend sapien. Vestibulum purus quam, scelerisque ut, mollis sed, nonummy id, metus. Nullam accumsan lorem in dui. Cras ultricies mi eu turpis hendrerit fringilla. Vestibulum ante ipsum primis in faucibus orci luctus et ultrices posuere cubilia Curae; In ac dui quis mi consectetuer lacinia. Nam pretium turpis et arcu. Duis arcu tortor, suscipit eget, imperdiet nec, imperdiet iaculis, ipsum. Sed aliquam ultrices mauris. Integer ante arcu, accumsan a, consectetuer eget, posuere ut, mauris. Praesent adipiscing. Phasellus ullamcorper ipsum rutrum nunc. Nunc nonummy metus. Vestibulum volutpat pretium libero. Cras id dui. Aenean ut eros et nisl sagittis vestibulum. Nullam nulla.',",
                  description: 'Lorem ipsum dolor sit amet, ',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  duration: 1,
                  publication_date: '2008-07-29T14:58:04.000Z',
                  requires_subscription: EnumYesNo.NO,
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /long 2120 vs 100/ }
      );
    });

    it('video price type', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  price: '1.99',
                  // @ts-expect-error testing bad option
                  'price:type': 'subscription',
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /is not "rent" or "purchase"/ }
      );
    });

    it('video price currency', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  price: '1.99',
                  'price:currency': 'dollar',
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /abbrieviation for the country currency/ }
      );
    });

    it('video price resolution', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  price: '1.99',
                  // @ts-expect-error testing bad option
                  'price:resolution': '1920x1080',
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /is not hd or sd/ }
      );
    });

    it('requires video price type when price is not provided', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  platform: 'tv',
                  price: '',
                  // @ts-expect-error testing bad option
                  'platform:relationship': 'mother',
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /priceType is required when price is not provided/ }
      );
    });

    it('video platform relationship', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  platform: 'tv',
                  // @ts-expect-error testing bad option
                  'platform:relationship': 'mother',
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /is not a valid value for attr: "platform:relationship"/ }
      );
    });

    it('throws without a restriction of allow or deny', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  restriction: 'IE GB US CA',
                  // @ts-expect-error testing bad option
                  'restriction:relationship': 'father',
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /must be either allow or deny/ }
      );
    });

    it('throws if it gets a rating out of bounds', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  restriction: 'IE GB US CA',
                  rating: 6,
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /0 and 5/ }
      );
    });

    it('throws if it gets an invalid video restriction', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  rating: 5,
                  restriction: 's',

                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /country codes/ }
      );
    });

    it('throws if it gets an invalid value for family friendly', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  rating: 5,
                  // @ts-expect-error testing bad option
                  family_friendly: 'foo',

                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /family friendly/ }
      );
    });

    for (const field of [
      'requires_subscription',
      'live',
      'player_loc:allow_embed',
    ] as const) {
      it(`throws if it gets an invalid value for ${field}`, () => {
        assert.throws(
          function () {
            validateSMIOptions(
              {
                ...itemTemplate,
                url: 'https://example.com/video',
                video: [
                  {
                    title: 'Video',
                    description: 'Lorem ipsum',
                    player_loc: 'https://example.com/player',
                    thumbnail_loc: 'https://example.com/thumb.jpg',
                    [field]: 'maybe-yes',
                    tag: [],
                  },
                ],
              },
              ErrorLevel.THROW
            );
          },
          (err: Error) =>
            err.name === 'InvalidVideoYesNo' &&
            err.message.includes(field) &&
            err.message.includes('"maybe-yes"')
        );
      });
    }

    it('throws if it gets a category that is too long', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  rating: 5,
                  category:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpghttps://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpghttps://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpghttps://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /video category can only be 256/ }
      );
    });

    it('throws if it gets a negative view count', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  restriction: 'IE GB US CA',
                  rating: 5,
                  view_count: -1,
                  tag: [],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /positive/ }
      );
    });

    it('throws if it gets more than 32 tags', () => {
      assert.throws(
        function () {
          validateSMIOptions(
            {
              ...itemTemplate,
              url: 'https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
              video: [
                {
                  title: "2008:E2 - Burnout Paradise: Millionaire's Club",
                  description: 'Lorem ipsum',
                  player_loc:
                    'https://roosterteeth.com/embed/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club',
                  thumbnail_loc:
                    'https://rtv3-img-roosterteeth.akamaized.net/uploads/images/e82e1925-89dd-4493-9bcf-cdef9665d726/sm/ep298.jpg',
                  restriction: 'IE GB US CA',
                  rating: 5,
                  tag: [
                    'one',
                    'two',
                    'three',
                    'four',
                    '5',
                    '6',
                    '7',
                    '8',
                    '9',
                    '10',
                    '11',
                    '12',
                    '13',
                    '14',
                    '15',
                    '16',
                    '17',
                    '18',
                    '19',
                    '20',
                    '21',
                    '22',
                    '23',
                    '24',
                    '25',
                    '26',
                    '27',
                    '28',
                    '29',
                    '30',
                    '31',
                    '32',
                    '33',
                  ],
                },
              ],
            },
            ErrorLevel.THROW
          );
        },
        { message: /32 tags/ }
      );
    });
  });

  describe('lineSeparatedURLsToSitemap', () => {
    let rs: Readable;
    let ws: Writable;
    let drain: string[];
    const sampleURLs = ['http://example.com', 'http://example.com/path'];
    let content: string;
    beforeEach(() => {
      drain = [];
      content = sampleURLs.join('\n');
      rs = new Readable({
        read(size): void {
          if (!content) this.push(null);
          else {
            this.push(content.slice(0, size));
            content = content.slice(size);
          }
        },
      });

      ws = new Writable({
        objectMode: true,
        write(smi, enc, next): void {
          if (smi) {
            drain.push(smi);
          }
          next();
        },
      });
    });

    it('turns a line-separated stream into a sitemap', async () => {
      await new Promise<void>((resolve) => {
        lineSeparatedURLsToSitemapOptions(rs).pipe(ws);
        ws.on('finish', () => resolve());
      });
      assert.strictEqual(drain.length, 2);
      assert.strictEqual(drain[0], sampleURLs[0]);
      assert.strictEqual(drain[1], sampleURLs[1]);
    });

    it('turns a line-separated JSON stream into a sitemap', async () => {
      const osampleURLs: { url: string }[] = sampleURLs.map((url) => ({ url }));
      await new Promise<void>((resolve) => {
        content = osampleURLs.map((url) => JSON.stringify(url)).join('\n');
        lineSeparatedURLsToSitemapOptions(rs, { isJSON: true }).pipe(ws);
        ws.on('finish', () => resolve());
      });
      assert.strictEqual(drain.length, 2);
      assert.deepStrictEqual(drain[0], osampleURLs[0]);
      assert.deepStrictEqual(drain[1], osampleURLs[1]);
    });

    it('respects explicit input modes after trimming and skipping blanks', async () => {
      const input = () => Readable.from(['\ufeff {"url":"/a"} \n\n  \t\n']);
      assert.deepEqual(
        await lineSeparatedURLsToSitemapOptions(input(), {
          isJSON: true,
        }).toArray(),
        [{ url: '/a' }]
      );

      assert.deepEqual(
        await lineSeparatedURLsToSitemapOptions(input(), {
          isJSON: false,
        }).toArray(),
        ['{"url":"/a"}']
      );
    });

    it('accepts a JSON array line only when a mode is given', async () => {
      const read = (isJSON?: boolean) =>
        lineSeparatedURLsToSitemapOptions(Readable.from(['["/a"]']), {
          isJSON,
        }).toArray();
      assert.deepEqual(await read(true), [['/a']]);
      assert.deepEqual(await read(false), ['["/a"]']);
      await assert.rejects(read(), {
        message: 'Expected a URL or JSON object, got ["/a"]',
      });
    });

    it('rejects a tab inside a URL line unless isJSON is false', async () => {
      const read = (line: string, isJSON?: boolean) =>
        lineSeparatedURLsToSitemapOptions(Readable.from([line]), {
          isJSON,
        }).toArray();
      await assert.rejects(read('/ok\n/a\t2026-01-02'), {
        message:
          'Expected one URL per line, got a tab in /a\\t2026-01-02. To set lastmod or other fields, use a JSON object',
      });
      assert.deepEqual(await read('/a\t2026-01-02', false), ['/a\t2026-01-02']);
      assert.deepEqual(await read('\t/a\t\n{\t"url":\t"/b"\t}'), [
        '/a',
        { url: '/b' },
      ]);
    });

    it('shows the text around the tab in a long line', async () => {
      const url = `https://example.com/${'a'.repeat(200)}`;
      const read = (line: string) =>
        lineSeparatedURLsToSitemapOptions(Readable.from([line])).toArray();
      await assert.rejects(read(`${url}\t2026-01-02`), {
        message: `Expected one URL per line, got a tab in ...${'a'.repeat(89)}\\t2026-01-02. To set lastmod or other fields, use a JSON object`,
      });

      await assert.rejects(read(`/a\t${url}`), {
        message: `Expected one URL per line, got a tab in /a\\t${url.slice(0, 97)}.... To set lastmod or other fields, use a JSON object`,
      });

      await assert.rejects(read(`${url}\t${url}`), {
        message: `Expected one URL per line, got a tab in ...${'a'.repeat(50)}\\t${url.slice(0, 49)}.... To set lastmod or other fields, use a JSON object`,
      });
    });

    it('shortens a long JSON array in the error', async () => {
      const array = JSON.stringify(Array(1000).fill({ url: '/a' }));
      await assert.rejects(
        lineSeparatedURLsToSitemapOptions(Readable.from([array])).toArray(),
        {
          message: `Expected a URL or JSON object, got ${array.slice(0, 100)}...`,
        }
      );
    });

    it('reports malformed JSON on the returned stream', async () => {
      await assert.rejects(
        lineSeparatedURLsToSitemapOptions(Readable.from(['  {bad}'])).toArray(),
        SyntaxError
      );
    });

    it('fails with the error of a missing input file', async () => {
      await assert.rejects(
        lineSeparatedURLsToSitemapOptions(
          createReadStream('no-such-file.txt')
        ).toArray(),
        { code: 'ENOENT' }
      );
    });

    it('does not hide an input error that nothing handles', async () => {
      await assert.rejects(
        runScript(`
          sitemap
            .lineSeparatedURLsToSitemapOptions(createReadStream('no-such-file.txt'))
            .pipe(process.stdout);`),
        { code: 1, stderr: /ENOENT/ }
      );
    });

    it('closes the input when it is destroyed early', async () => {
      const input = new Readable({ read(): void {} });
      input.push('https://example.com/a\n');
      const items = lineSeparatedURLsToSitemapOptions(input);
      await once(items, 'readable');
      items.destroy();
      await closedEarly(input);
    });

    it('leaves a server able to reply to an upload it stops reading', async () => {
      const status = await rejectUpload((req) =>
        lineSeparatedURLsToSitemapOptions(req)
      );
      assert.strictEqual(status, 400);
    });
  });

  describe('ReadlineStream', () => {
    it('fails with the error of its input', async () => {
      await assert.rejects(
        new ReadlineStream({
          input: createReadStream('no-such-file.txt'),
        }).toArray(),
        { code: 'ENOENT' }
      );
    });

    it(
      'fails if its input closes before it ends',
      { timeout: 5000 },
      async () => {
        const input = new Readable({ read(): void {} });
        input.push('https://example.com/a\n');
        const lines = new ReadlineStream({ input }).toArray();
        setImmediate(() => input.destroy());
        await assert.rejects(lines, { code: 'ERR_STREAM_PREMATURE_CLOSE' });
      }
    );

    it('stops reading its input while nothing reads the lines', async () => {
      const total = 1000;
      let pulled = 0;
      const input = new Readable({
        read(): void {
          this.push(
            pulled++ < total ? 'https://example.com/a\n'.repeat(1000) : null
          );
        },
      });
      const lines = new ReadlineStream({ input });
      await once(lines, 'readable');
      for (let turn = 0; turn < total; turn++) {
        await new Promise(setImmediate);
      }
      assert.ok(pulled < total / 10, `pulled ${pulled} chunks`);
      lines.destroy();
    });

    it('leaves the writable side of a duplex input open', async () => {
      const input = new Duplex({
        read(): void {},
        write(chunk, enc, next): void {
          next();
        },
      });
      input.push('https://example.com/a');
      input.push(null);
      const lines = new ReadlineStream({ input });
      const closed = once(lines, 'close');
      assert.deepStrictEqual(await lines.toArray(), ['https://example.com/a']);
      await closed;
      assert.strictEqual(input.destroyed, false);
    });
  });

  describe('normalizeURL', () => {
    it('turns strings into full urls', () => {
      assert.strictEqual(
        normalizeURL('http://example.com').url,
        'http://example.com/'
      );
    });

    it('prepends paths with the provided hostname', () => {
      assert.strictEqual(
        normalizeURL('/', 'http://example.com').url,
        'http://example.com/'
      );
    });

    it('turns img prop provided as string into array of object', () => {
      const url = { url: 'http://example.com', img: 'http://example.com/img' };
      assert.strictEqual(
        normalizeURL(url).img[0].url,
        'http://example.com/img'
      );
    });

    it('turns img prop provided as object into array of object', () => {
      const url = {
        url: 'http://example.com',
        img: { url: 'http://example.com/img', title: 'some thing' },
      };
      assert.strictEqual(
        normalizeURL(url).img[0].url,
        'http://example.com/img'
      );
      assert.strictEqual(normalizeURL(url).img[0].title, 'some thing');
    });

    it('turns img prop provided as array of strings into array of object', () => {
      const url = {
        url: 'http://example.com',
        img: ['http://example.com/img', '/img2'],
      };
      assert.strictEqual(
        normalizeURL(url, 'http://example.com/').img[0].url,
        'http://example.com/img'
      );

      assert.strictEqual(
        normalizeURL(url, 'http://example.com/').img[1].url,
        'http://example.com/img2'
      );
    });

    it('handles a valid img prop without transformation', () => {
      const url = {
        url: 'http://example.com',
        img: [
          {
            url: 'http://test.com/img2.jpg',
            caption: 'Another image',
            title: 'The Title of Image Two',
            geoLocation: 'London, United Kingdom',
            license: 'https://creativecommons.org/licenses/by/4.0/',
          },
        ],
      };
      const normal = normalizeURL(url, 'http://example.com/').img[0];
      assert.strictEqual(normal.url, 'http://test.com/img2.jpg');
      assert.strictEqual(normal.caption, 'Another image');
      assert.strictEqual(normal.title, 'The Title of Image Two');
      assert.strictEqual(normal.geoLocation, 'London, United Kingdom');
      assert.strictEqual(
        normal.license,
        'https://creativecommons.org/licenses/by/4.0/'
      );
    });

    it('ensures img is always an array', () => {
      const url = { url: 'http://example.com' };
      assert.ok(Array.isArray(normalizeURL(url).img));
    });

    it('ensures links is always an array', () => {
      assert.ok(Array.isArray(normalizeURL('http://example.com').links));
    });

    it('prepends provided hostname to links', () => {
      const url = {
        url: 'http://example.com',
        links: [{ url: '/lang', lang: 'en-us' }],
      };
      assert.strictEqual(
        normalizeURL(url, 'http://example.com').links[0].url,
        'http://example.com/lang'
      );
    });

    it('does not prepend provided hostname to links that already have a hostname', async () => {
      const sms = new SitemapStream({ hostname: 'https://example.ru/' });
      sms.write({
        url: '/docs',
        links: [
          { lang: 'ru', url: 'https://example.ru/docs' },
          { lang: 'en', url: 'https://example.com/docs' },
        ],
      });
      sms.end();

      assert.ok(
        (await streamToPromise(sms))
          .toString()
          .includes('https://example.com/docs')
      );

      const url = {
        url: 'http://example.ru',
        links: [
          { url: 'http://example.com/lang', lang: 'en-us' },
          { url: '/lang', lang: 'en-us' },
        ],
      };
      assert.strictEqual(
        normalizeURL(url, 'http://example.ru').links[0].url,
        'http://example.com/lang'
      );
    });

    it('writes each URL the way new URL() does', () => {
      const urls = [
        'https://example.com',
        'https://example.com/',
        'http://a-b.example.com/a/b.c-d_e~f//g..h/',
        'https://example.com/a/./b/../c',
        'https://example.com/a/.',
        'https://example.com/.b',
        'https://example.com/%2e%2E/a',
        'https://example.com/a b',
        'https://example.com/a?b=c d#e f',
        'https://example.com:443/a',
        'https://EXAMPLE.com/A',
        'HTTPS://example.com/a',
        'https://user@example.com/a',
        'https://127.1/a',
        'https://1.0x7f/a',
        'https://bücher.example/ü',
        'https://xn--bcher-kva.example/a',
        'https://example.com/a\n',
        'https:/example.com/a',
        'https://example.com\\a',
      ];
      for (const url of urls) {
        const { href } = new URL(url);
        const item = normalizeURL({
          url,
          img: url,
          links: [{ lang: 'en', url }],
          ampLink: url,
        });
        assert.deepEqual(
          [item.url, item.img[0].url, item.links[0].url, item.ampLink],
          [href, href, href, href]
        );
      }
    });

    it('converts a URL object to a string', () => {
      const url = new URL('https://example.com/a') as unknown as string;
      const item = normalizeURL({ url, img: { url } });
      assert.equal(item.url, 'https://example.com/a');
      assert.equal(item.img[0].url, 'https://example.com/a');
    });

    it('throws on a bad hostname, even for an absolute URL', () => {
      for (const hostname of ['', 'example.com']) {
        assert.throws(
          () => normalizeURL({ url: 'https://example.com/a' }, hostname),
          { code: 'ERR_INVALID_URL' }
        );
      }
    });

    describe('URLs other than the page URL', () => {
      const item = (value?: string) => ({
        url: 'https://example.com/',
        ampLink: value,
        androidLink: value,
        img: [{ url: 'https://example.com/i.jpg', license: value }],
        video: [
          {
            title: 'title',
            description: 'description',
            thumbnail_loc: value as string,
            content_loc: value,
            player_loc: value,
            gallery_loc: value,
            'uploader:info': value,
          },
        ],
      });
      const urls = (value?: string, hostname?: string) => {
        const { ampLink, androidLink, img, video } = normalizeURL(
          item(value),
          hostname
        );
        return {
          ampLink,
          androidLink,
          license: img[0].license,
          thumbnail_loc: video[0].thumbnail_loc,
          content_loc: video[0].content_loc,
          player_loc: video[0].player_loc,
          gallery_loc: video[0].gallery_loc,
          'uploader:info': video[0]['uploader:info'],
        };
      };
      const all = (value?: string) => ({
        ampLink: value,
        androidLink: value,
        license: value,
        thumbnail_loc: value,
        content_loc: value,
        player_loc: value,
        gallery_loc: value,
        'uploader:info': value,
      });

      it('are completed with the hostname and escaped', () => {
        assert.deepStrictEqual(
          urls('/ü a', 'https://example.com'),
          all('https://example.com/%C3%BC%20a')
        );
      });

      it('are escaped without a hostname', () => {
        assert.deepStrictEqual(
          urls('https://cdn.example.com/ü a'),
          all('https://cdn.example.com/%C3%BC%20a')
        );
      });

      it('are not escaped twice', () => {
        const url = 'https://cdn.example.com/%C3%BC%20a?b=%26';
        assert.deepStrictEqual(urls(url, 'https://example.com'), all(url));
      });

      it('are unchanged if they are not absolute and there is no hostname', () => {
        assert.deepStrictEqual(urls('/ü a'), all('/ü a'));
      });

      it('are unchanged if they cannot be read as a URL', () => {
        assert.deepStrictEqual(
          urls('https://[x', 'https://example.com'),
          all('https://[x')
        );
      });

      it('keep the scheme of an app link', () => {
        const url = 'android-app://com.example/https/example.com/a';
        assert.deepStrictEqual(urls(url, 'https://example.com'), all(url));
      });

      it('stay missing or empty', () => {
        assert.deepStrictEqual(
          urls(undefined, 'https://example.com'),
          all(undefined)
        );
        assert.deepStrictEqual(urls('', 'https://example.com'), all(''));

        const normal = normalizeURL(
          {
            url: '/',
            img: [{ url: '/i.jpg' }],
            video: { thumbnail_loc: '/t.jpg', title: 'a', description: 'b' },
          },
          'https://example.com'
        );
        assert.ok(!('ampLink' in normal));
        assert.ok(!('androidLink' in normal));
        assert.ok(!('license' in normal.img[0]));
        assert.ok(!('content_loc' in normal.video[0]));
      });
    });

    describe('video', () => {
      it('is ensured to be an array', () => {
        assert.ok(Array.isArray(normalizeURL('http://example.com').video));
        const url = {
          url: 'http://example.com',
          video: { thumbnail_loc: 'foo', title: '', description: '' },
        };
        assert.strictEqual(normalizeURL(url).video[0].thumbnail_loc, 'foo');
      });

      it('turns boolean-like props into yes/no', () => {
        const url = {
          url: 'http://example.com',
          video: [
            {
              thumbnail_loc: 'foo',
              title: '',
              description: '',
              family_friendly: false,
              live: false,
              requires_subscription: false,
            },
            {
              thumbnail_loc: 'foo',
              title: '',
              description: '',
              family_friendly: true,
              live: true,
              requires_subscription: true,
            },
            {
              thumbnail_loc: 'foo',
              title: '',
              description: '',
              family_friendly: EnumYesNo.yes,
              live: EnumYesNo.yes,
              requires_subscription: EnumYesNo.yes,
            },
            {
              thumbnail_loc: 'foo',
              title: '',
              description: '',
              family_friendly: EnumYesNo.no,
              live: EnumYesNo.no,
              requires_subscription: EnumYesNo.no,
            },
          ],
        };
        const smv = normalizeURL(url).video;
        assert.strictEqual(smv[0].family_friendly, 'no');
        assert.strictEqual(smv[0].live, 'no');
        assert.strictEqual(smv[0].requires_subscription, 'no');
        assert.strictEqual(smv[1].family_friendly, 'yes');
        assert.strictEqual(smv[1].live, 'yes');
        assert.strictEqual(smv[1].requires_subscription, 'yes');
        assert.strictEqual(smv[2].family_friendly, 'yes');
        assert.strictEqual(smv[2].live, 'yes');
        assert.strictEqual(smv[2].requires_subscription, 'yes');
        assert.strictEqual(smv[3].family_friendly, 'no');
        assert.strictEqual(smv[3].live, 'no');
        assert.strictEqual(smv[3].requires_subscription, 'no');
      });

      it('ensures tag is always an array', () => {
        let url: SitemapItemLoose = {
          url: 'http://example.com',
          video: { thumbnail_loc: 'foo', title: '', description: '' },
        };
        assert.deepStrictEqual(normalizeURL(url).video[0].tag, []);
        url = {
          url: 'http://example.com',
          video: [
            { thumbnail_loc: 'foo', title: '', description: '', tag: 'fizz' },
            { thumbnail_loc: 'foo', title: '', description: '', tag: ['bazz'] },
          ],
        };
        assert.deepStrictEqual(normalizeURL(url).video[0].tag, ['fizz']);
        assert.deepStrictEqual(normalizeURL(url).video[1].tag, ['bazz']);
      });

      it('ensures rating is always a number', () => {
        const url = {
          url: 'http://example.com',
          video: [
            {
              thumbnail_loc: 'foo',
              title: '',
              description: '',
              rating: '5',
              view_count: '10000000000',
            },
            { thumbnail_loc: 'foo', title: '', description: '', rating: 4 },
          ],
        };
        // @ts-expect-error - Incomplete video for brevity
        assert.strictEqual(normalizeURL(url).video[0].rating, 5);
        // @ts-expect-error - Incomplete video for brevity
        assert.strictEqual(normalizeURL(url).video[0].view_count, 10000000000);
        // @ts-expect-error - Incomplete video for brevity
        assert.strictEqual(normalizeURL(url).video[1].rating, 4);
      });
    });

    describe('lastmod', () => {
      it('treats legacy ISO option like lastmod', () => {
        assert.strictEqual(
          normalizeURL({ url: 'http://example.com', lastmodISO: '2019-01-01' })
            .lastmod,
          '2019-01-01T00:00:00.000Z'
        );
      });

      it('turns all last mod strings into ISO timestamps', () => {
        assert.strictEqual(
          normalizeURL({ url: 'http://example.com', lastmod: '2019-01-01' })
            .lastmod,
          '2019-01-01T00:00:00.000Z'
        );

        assert.strictEqual(
          normalizeURL({
            url: 'http://example.com',
            lastmod: '2019-01-01T00:00:00.000Z',
          }).lastmod,
          '2019-01-01T00:00:00.000Z'
        );
      });

      it('date-only', () => {
        assert.strictEqual(
          normalizeURL(
            { url: 'http://example.com', lastmod: '2019-01-01' },
            undefined,
            true
          ).lastmod,
          '2019-01-01'
        );

        assert.strictEqual(
          normalizeURL(
            { url: 'http://example.com', lastmod: '2019-01-01T00:00:00.000Z' },
            undefined,
            true
          ).lastmod,
          '2019-01-01'
        );
      });

      it('supports reading off file mtime', () => {
        const { cacheFile, stat } = testUtil.createCache();

        const dt = new Date(stat.mtime);
        const lastmod = dt.toISOString();

        const smcfg = normalizeURL({
          url: 'http://example.com',
          lastmodfile: cacheFile,
          changefreq: EnumChangefreq.ALWAYS,
          priority: 0.9,
        });

        testUtil.unlinkCache();

        assert.strictEqual(smcfg.lastmod, lastmod);
      });
    });
  });

  describe('mergeStreams', () => {
    it('works without options passed', async () => {
      const in1 = Readable.from(['a', 'b']);
      const in2 = Readable.from(['c', 'd']);
      const memStream = new MemoryStream();
      const memDone = finishedP(memStream);
      const mergeStream = mergeStreams([in1, in2]);

      const chunks: Buffer[] = [];
      memStream.on('data', (chunk) => chunks.push(chunk));

      mergeStream.pipe(memStream);

      // Wait for all merged data to be written into memStream and its
      // readable side to end, rather than assuming that happens within the
      // same tick as the source streams finishing (that timing isn't
      // guaranteed across Node versions).
      await memDone;

      const str = Buffer.concat(chunks).toString();

      assert.ok(str.includes('a'));
      assert.ok(str.includes('b'));
      assert.ok(str.includes('c'));
      assert.ok(str.includes('d'));
      assert.ok(!str.includes('e'));
    });

    it('works in objectMode', async () => {
      const in1 = Readable.from([{ value: 'a' }, { value: 'b' }], {
        objectMode: true,
      });
      const in2 = Readable.from([{ value: 'c' }, { value: 'd' }], {
        objectMode: true,
      });
      // @ts-expect-error - MemoryStream actually supports objectMode despite type definition
      const memStream = new MemoryStream(undefined, { objectMode: true });
      const in1Done = finishedP(in1);
      const in2Done = finishedP(in2);
      const mergeStream = mergeStreams([in1, in2], { objectMode: true });

      mergeStream.pipe(memStream);

      await Promise.all([in1Done, in2Done]);

      const items: { value: string }[] = [];
      let str = '';

      while (true) {
        const item: { value: string } = memStream.read();
        if (item === null) {
          break;
        }
        items.push(item);
        str += item.value;
      }

      assert.strictEqual(str.length, 4);
      assert.ok(str.includes('a'));
      assert.ok(str.includes('b'));
      assert.ok(str.includes('c'));
      assert.ok(str.includes('d'));
      assert.ok(!str.includes('e'));
    });
  });

  describe('mergeStreams failures', () => {
    const objects = (count: number): Readable =>
      Readable.from(Array.from({ length: count }, (_, i) => ({ i })));

    it('fails with the error of a missing input file', async () => {
      await assert.rejects(
        mergeStreams([
          Readable.from(['a']),
          createReadStream('no-such-file.txt'),
        ]).toArray(),
        { code: 'ENOENT' }
      );
    });

    it('does not hide an input error that nothing handles', async () => {
      await assert.rejects(
        runScript(`
          sitemap
            .mergeStreams([createReadStream('no-such-file.txt')])
            .pipe(process.stdout);`),
        { code: 1, stderr: /ENOENT/ }
      );
    });

    it('fails with an input error that comes right after the last byte', async () => {
      const failsAtEnd = (): Readable => {
        const input = new Readable({
          read(): void {
            this.push('truncated');
            this.push(null);
          },
        });
        input.on('end', () => input.destroy(new Error('checksum mismatch')));
        return input;
      };
      for (const read of [
        lineSeparatedURLsToSitemapOptions,
        (input: Readable): Readable => mergeStreams([input]),
      ]) {
        await assert.rejects(read(failsAtEnd()).toArray(), {
          message: 'checksum mismatch',
        });
      }
    });

    it('closes the other inputs when one fails', async () => {
      const open = new Readable({ read(): void {} });
      const merged = mergeStreams([open, createReadStream('no-such-file.txt')]);
      await Promise.all([
        closedEarly(open),
        assert.rejects(merged.toArray(), { code: 'ENOENT' }),
      ]);
    });

    it('leaves a server able to reply to an upload it stops reading', async () => {
      const status = await rejectUpload((req) => mergeStreams([req]));
      assert.strictEqual(status, 400);
    });

    it(
      'ends when its inputs end, even if they never close',
      { timeout: 5000 },
      async () => {
        const neverCloses = (data: string): Readable =>
          new Readable({
            read(): void {
              this.push(data);
              this.push(null);
            },
            destroy(): void {},
          });
        const merged = mergeStreams([neverCloses('a'), neverCloses('b')]);
        assert.strictEqual(
          Buffer.concat(await merged.toArray()).toString(),
          'ab'
        );
      }
    );

    it('delivers every item to a slow reader', async () => {
      const received: unknown[] = [];
      await pipeline(
        mergeStreams([objects(100), objects(100)], { objectMode: true }),
        new Writable({
          objectMode: true,
          highWaterMark: 1,
          write(item, enc, next): void {
            received.push(item);
            setImmediate(next);
          },
        })
      );
      assert.strictEqual(received.length, 200);
    });

    it('stops reading an input that always has data when it is destroyed', async () => {
      const { stdout } = await runScript(`
        import { Readable } from 'node:stream';
        const input = new Readable({
          objectMode: true,
          read() { this.push({ url: '/' }); },
        });
        const merged = sitemap.mergeStreams([input], { objectMode: true });
        merged.once('data', () => merged.destroy());
        input.once('close', () => console.log('closed'));`);
      assert.strictEqual(stdout, 'closed\n');
    });

    it('merges many streams without a listener leak warning', async () => {
      const { stdout, stderr } = await runScript(`
        import { Readable } from 'node:stream';
        const sources = Array.from({ length: 20 }, () => Readable.from(['a']));
        sitemap.mergeStreams(sources).pipe(process.stdout);`);
      assert.strictEqual(stdout, 'a'.repeat(20));
      assert.strictEqual(stderr, '');
    });

    it('keeps an unlimited listener count unlimited', async () => {
      const { stdout, stderr } = await runScript(`
        import { EventEmitter } from 'node:events';
        import { Readable } from 'node:stream';
        EventEmitter.defaultMaxListeners = 0;
        const merged = sitemap.mergeStreams([Readable.from(['a'])]);
        for (let i = 0; i < 20; i++) merged.on('end', () => undefined);
        merged.pipe(process.stdout);`);
      assert.strictEqual(stdout, 'a');
      assert.strictEqual(stderr, '');
    });

    it('ends when there is nothing to merge', { timeout: 5000 }, async () => {
      assert.deepStrictEqual(await mergeStreams([]).toArray(), []);
    });
  });

  describe('joinChunks', () => {
    // Not compose() or toArray(), which can merge chunks on Node.js 22
    const join = async (chunks: string[]): Promise<Buffer[]> => {
      const output: Buffer[] = [];
      await pipeline(
        Readable.from(chunks),
        joinChunks(),
        new Writable({
          write(chunk, enc, next): void {
            output.push(chunk);
            next();
          },
        })
      );
      return output;
    };

    it('joins small chunks and keeps the partial last one', async () => {
      const entry = '<url><loc>https://example.com/é/😀</loc></url>';
      const input = Array.from({ length: 5000 }, (_, i) => `${i}${entry}`);
      const output = await join(input);

      assert.strictEqual(Buffer.concat(output).toString(), input.join(''));
      const last = output.pop();
      assert.ok(last && last.length < 64 * 1024);
      assert.ok(output.length > 1);
      for (const chunk of output) {
        assert.ok(chunk.toString().length >= 64 * 1024);
      }
    });

    it('emits one chunk for input below the chunk size', async () => {
      const output = await join(['<urlset>', '</urlset>']);
      assert.deepStrictEqual(output.map(String), ['<urlset></urlset>']);
    });

    it('adds no chunk when the input ends on the chunk size', async () => {
      const output = await join(['a'.repeat(64 * 1024 - 1), 'b']);
      assert.strictEqual(output.length, 1);
    });

    it('emits nothing for empty input', async () => {
      assert.deepStrictEqual(await join([]), []);
    });
  });

  describe('pipeSitemapToFile with gzip', () => {
    const items = function* (count = Infinity): Generator<string> {
      for (let i = 0; i < count; i++) yield `https://example.com/${i}`;
    };

    it('writes the same XML as without gzip', async () => {
      const write = async (gzip: boolean): Promise<Buffer> => {
        const chunks: Buffer[] = [];
        const file = new Writable({
          write(chunk, enc, next): void {
            chunks.push(Buffer.from(chunk));
            next();
          },
        });
        const sitemap = new SitemapStream();
        pipeSitemapToFile(sitemap, file, gzip, assert.ifError);
        Readable.from(items(5000)).pipe(sitemap);
        await finishedP(file);
        return Buffer.concat(chunks);
      };
      const [zipped, plain] = [await write(true), await write(false)];
      assert.ok(gunzipSync(zipped).equals(plain));
    });

    it('gives gzip chunks of about 64 KB', async () => {
      const spy = mock.method(Gzip.prototype, '_transform');
      try {
        const file = new Writable({ write: (chunk, enc, next) => next() });
        const sitemap = new SitemapStream();
        pipeSitemapToFile(sitemap, file, true, assert.ifError);
        Readable.from(items(20000)).pipe(sitemap);
        await finishedP(file);
        const sizes = spy.mock.calls
          .map((c) => c.arguments[0].length)
          .filter((size) => size > 0);
        const small = sizes.filter((size) => size < 64 * 1024);
        assert.ok(sizes.length > 10, `${sizes.length} chunks`);
        assert.ok(small.length <= 1, `${small.length} small chunks`);
      } finally {
        spy.mock.restore();
      }
    });

    it('stops reading while the file is stalled', async () => {
      let read = 0;
      const source = Readable.from(
        (function* (): Generator<string> {
          for (const item of items()) {
            read++;
            yield `${item}/${Array.from({ length: 20 }, () => Math.random().toString(36).slice(2)).join('')}`;
          }
        })()
      );
      const sitemap = new SitemapStream();
      const errors: Error[] = [];
      const file = new Writable({ highWaterMark: 1, write(): void {} });
      pipeSitemapToFile(sitemap, file, true, (err) => errors.push(err));
      source.pipe(sitemap);

      let before = -1;
      const deadline = Date.now() + 10000;
      while (read !== before) {
        assert.ok(Date.now() < deadline, `still reading after ${read} items`);
        before = read;
        await sleep(200);
      }
      assert.ok(read > 0 && read < 10000, `read ${read} items`);

      source.destroy();
      file.destroy();
      await assert.rejects(finishedP(sitemap));
      assert.strictEqual(errors.length, 1);
    });

    it('fails the write stream when gzip fails', async () => {
      const failure = new Error('gzip failed');
      const failing = mock.method(
        Gzip.prototype,
        '_transform',
        (chunk: Buffer, enc: string, cb: (err: Error) => void) => cb(failure)
      );
      try {
        const sitemap = new SitemapStream();
        const file = new Writable({ write: (chunk, enc, next) => next() });
        const onError = mock.fn();
        pipeSitemapToFile(sitemap, file, true, onError);
        const failed = assert.rejects(finishedP(file), failure);
        sitemap.end('https://example.com/');
        await failed;
        assert.strictEqual(onError.mock.calls[0].arguments[0], failure);
        assert.strictEqual(sitemap.destroyed, true);
      } finally {
        failing.mock.restore();
      }
    });

    it('destroys the sitemap when the file fails', async () => {
      const failure = new Error('disk full');
      const sitemap = new SitemapStream();
      const file = new Writable({ write: (chunk, enc, next) => next(failure) });
      const failed = new Promise((resolve) =>
        pipeSitemapToFile(sitemap, file, true, resolve)
      );
      sitemap.end('https://example.com/');
      assert.strictEqual(await failed, failure);
      assert.strictEqual(sitemap.destroyed, true);
    });
  });

  describe('findUp', () => {
    it('finds the nearest match in a parent directory', () => {
      const root = mkdtempSync(join(tmpdir(), 'sitemap-findup-'));
      try {
        const deep = join(root, 'a', 'b');
        mkdirSync(join(root, 'a', 'schema'), { recursive: true });
        mkdirSync(join(root, 'schema'));
        mkdirSync(deep, { recursive: true });
        writeFileSync(join(root, 'a', 'schema', 'all.xsd'), '');
        writeFileSync(join(root, 'schema', 'all.xsd'), '');
        assert.strictEqual(
          findUp('schema/all.xsd', deep),
          join(root, 'a', 'schema', 'all.xsd')
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it('returns undefined when nothing matches up to the root', () => {
      const root = mkdtempSync(join(tmpdir(), 'sitemap-findup-'));
      try {
        assert.strictEqual(findUp('no-such-file-7c1f2e.json', root), undefined);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });
});
