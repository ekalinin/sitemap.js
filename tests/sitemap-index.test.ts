import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  ChangeFreqInvalidError,
  EnumChangefreq,
  InvalidLimitError,
  InvalidURLError,
  LIMITS,
  SitemapStream,
  type SitemapStreamOptions,
} from '../dist/index.js';
import { devNull, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  createWriteStream,
  createReadStream,
  statSync,
} from 'node:fs';
import {
  SitemapIndexStream,
  SitemapAndIndexStream,
} from '../dist/lib/sitemap-index-stream.js';
import { streamToPromise } from '../dist/lib/sitemap-stream.js';
import {
  type DuplexOptions,
  finished as finishedCallback,
  PassThrough,
  Readable,
  type TransformCallback,
  Writable,
} from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { readFileSync, WriteStream } from 'node:fs';
import { promisify } from 'node:util';
import {
  ErrorLevel,
  type IndexItem,
  type Logger,
  type SitemapItemLoose,
  type NSArgs,
} from '../dist/lib/types.js';

const finished = promisify(finishedCallback);
type SitemapWrite = (item: string, cb: (err?: Error | null) => void) => void;

const xmlDef = '<?xml version="1.0" encoding="UTF-8"?>';

describe('sitemapIndex', () => {
  describe('validation', () => {
    it('should reject invalid URL in THROW mode', async () => {
      const smis = new SitemapIndexStream({ level: ErrorLevel.THROW });
      smis.write('not a url');
      smis.end();
      await assert.rejects(
        streamToPromise(smis),
        /Invalid URL in sitemap index/
      );
    });

    it('checks the length of a URL after it escapes it', async () => {
      const start = 'https://www.example.com/';
      const longest = start + '日'.repeat(224) + 'a'.repeat(8);
      assert.equal(new URL(longest).href.length, 2048);

      const write = async (url: string) => {
        const smis = new SitemapIndexStream({ level: ErrorLevel.THROW });
        smis.end(url);
        return (await streamToPromise(smis)).toString();
      };

      assert.ok((await write(longest)).includes(new URL(longest).href));
      await assert.rejects(
        write(longest + 'a'),
        /Sitemap index URL exceeds maximum length of 2048 characters/
      );
    });

    it('escapes URLs once', async () => {
      const smis = new SitemapIndexStream({ level: ErrorLevel.THROW });
      smis.write('https://www.example.com/ümlat a.xml');
      smis.write({ url: 'https://www.example.com/%C3%BCmlat%20b.xml' });
      smis.end();
      const result = (await streamToPromise(smis)).toString();
      assert.ok(
        result.includes('<loc>https://www.example.com/%C3%BCmlat%20a.xml</loc>')
      );

      assert.ok(
        result.includes('<loc>https://www.example.com/%C3%BCmlat%20b.xml</loc>')
      );
    });

    it('should skip invalid URL in WARN mode', async (t) => {
      const warnMock = t.mock.method(console, 'warn');
      const smis = new SitemapIndexStream({ level: ErrorLevel.WARN });
      smis.write('not a url');
      smis.write('https://test.com/valid.xml');
      smis.end();
      const result = await streamToPromise(smis);
      assert.ok(result.toString().includes('https://test.com/valid.xml'));
      assert.ok(!result.toString().includes('not a url'));
      assert.strictEqual(warnMock.mock.calls.length, 1);
      assert.ok(
        (warnMock.mock.calls[0].arguments[0] as string).includes('Invalid URL')
      );
    });

    it('should skip invalid URL in SILENT mode', async (t) => {
      const warnMock = t.mock.method(console, 'warn');
      const smis = new SitemapIndexStream({ level: ErrorLevel.SILENT });
      smis.write('not a url');
      smis.write('https://test.com/valid.xml');
      smis.end();
      const result = await streamToPromise(smis);
      assert.ok(result.toString().includes('https://test.com/valid.xml'));
      assert.ok(!result.toString().includes('not a url'));
      assert.strictEqual(warnMock.mock.calls.length, 0);
    });

    it('should reject empty URL in THROW mode', async () => {
      const smis = new SitemapIndexStream({ level: ErrorLevel.THROW });
      smis.write({ url: '' });
      smis.end();
      await assert.rejects(
        streamToPromise(smis),
        /URL must be a non-empty string/
      );
    });

    it('should reject null URL in THROW mode', async () => {
      const smis = new SitemapIndexStream({ level: ErrorLevel.THROW });
      smis.write({ url: null as unknown as string });
      smis.end();
      await assert.rejects(
        streamToPromise(smis),
        /URL must be a non-empty string/
      );
    });

    it('should reject invalid lastmod date in THROW mode', async () => {
      const smis = new SitemapIndexStream({ level: ErrorLevel.THROW });
      smis.write({ url: 'https://test.com/s1.xml', lastmod: 'invalid-date' });
      smis.end();
      await assert.rejects(streamToPromise(smis), /Invalid lastmod date/);
    });

    it('should not output a partial sitemap element for an invalid lastmod in THROW mode', async () => {
      const smis = new SitemapIndexStream({ level: ErrorLevel.THROW });
      const chunks: string[] = [];
      smis.on('data', (chunk) => chunks.push(chunk.toString()));
      smis.write({ url: 'https://test.com/s1.xml', lastmod: 'invalid-date' });
      smis.end();
      await assert.rejects(finished(smis), /Invalid lastmod date/);
      assert.doesNotMatch(chunks.join(''), /<sitemap>|<loc>/);
    });

    it('should skip invalid lastmod date in WARN mode and continue', async (t) => {
      const warnMock = t.mock.method(console, 'warn');
      const smis = new SitemapIndexStream({ level: ErrorLevel.WARN });
      smis.write({ url: 'https://test.com/s1.xml', lastmod: 'invalid-date' });
      smis.write({ url: 'https://test.com/s2.xml', lastmod: '2018-11-26' });
      smis.end();
      const result = await streamToPromise(smis);
      assert.ok(result.toString().includes('https://test.com/s1.xml'));
      assert.ok(result.toString().includes('https://test.com/s2.xml'));
      assert.ok(result.toString().includes('2018-11-26'));
      assert.strictEqual(warnMock.mock.calls.length, 1);
      assert.ok(
        (warnMock.mock.calls[0].arguments[0] as string).includes(
          'Invalid lastmod date'
        )
      );
    });

    it('should skip invalid lastmod date in SILENT mode without warning', async (t) => {
      const warnMock = t.mock.method(console, 'warn');
      const smis = new SitemapIndexStream({ level: ErrorLevel.SILENT });
      smis.write({ url: 'https://test.com/s1.xml', lastmod: 'invalid-date' });
      smis.write({ url: 'https://test.com/s2.xml' });
      smis.end();
      const result = await streamToPromise(smis);
      assert.ok(result.toString().includes('https://test.com/s1.xml'));
      assert.ok(result.toString().includes('https://test.com/s2.xml'));
      assert.strictEqual(warnMock.mock.calls.length, 0);
    });
  });

  it('build sitemap index', async () => {
    const expectedResult =
      xmlDef +
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      '<sitemap>' +
      '<loc>https://test.com/s1.xml</loc>' +
      '</sitemap>' +
      '<sitemap>' +
      '<loc>https://test.com/s2.xml</loc>' +
      '</sitemap>' +
      '</sitemapindex>';
    const smis = new SitemapIndexStream();
    smis.write('https://test.com/s1.xml');
    smis.write('https://test.com/s2.xml');
    smis.end();
    const result = await streamToPromise(smis);

    assert.strictEqual(result.toString(), expectedResult);
  });

  describe('hostname', () => {
    const hostname = 'https://example.com/sub/';

    it('completes paths and keeps full URLs', async () => {
      const urls = ['/a.xml', 'b.xml', 'https://cdn.example.net/c.xml'];
      const smis = new SitemapIndexStream({
        hostname,
        level: ErrorLevel.THROW,
      });
      for (const url of urls) {
        smis.write(url);
        smis.write({ url });
      }
      smis.end();
      const xml = (await streamToPromise(smis)).toString();
      assert.deepStrictEqual(xml.match(/(?<=<loc>)[^<]*/g), [
        'https://example.com/a.xml',
        'https://example.com/a.xml',
        'https://example.com/sub/b.xml',
        'https://example.com/sub/b.xml',
        'https://cdn.example.net/c.xml',
        'https://cdn.example.net/c.xml',
      ]);
    });

    for (const url of ['ftp://example.com/a.xml', 'https://[a', '']) {
      it(`still rejects the sitemap URL "${url}"`, async () => {
        const smis = new SitemapIndexStream({
          hostname,
          level: ErrorLevel.THROW,
        });
        smis.end({ url });
        await assert.rejects(streamToPromise(smis), /Invalid .*sitemap index/);
      });
    }

    it('rejects an invalid hostname', () => {
      for (const invalid of ['ftp://example.com', 'example.com', '']) {
        assert.throws(
          () => new SitemapIndexStream({ hostname: invalid }),
          InvalidURLError
        );
      }
    });
  });

  describe('limits', () => {
    const { MAX_SITEMAPS_PER_INDEX, MAX_SITEMAP_BYTES } = LIMITS;
    const { THROW, WARN, SILENT } = ErrorLevel;
    const xslUrl = 'https://example.com/ü.xsl';

    const writeIndex = async (urls: Iterable<string>, level: ErrorLevel) => {
      const warnings: string[] = [];
      let sitemaps = 0;
      let bytes = 0;
      await pipeline(
        Readable.from(urls),
        new SitemapIndexStream({
          level,
          xslUrl,
          logger: (_level, message) => warnings.push(message),
        }),
        new Writable({
          write(chunk: Buffer, _encoding, cb): void {
            sitemaps += chunk.toString().split('<sitemap>').length - 1;
            bytes += chunk.length;
            cb();
          },
        })
      );
      return { warnings, sitemaps, bytes };
    };

    function* urlsFor(count: number): Generator<string> {
      for (let i = 0; i < count; i++) yield `https://example.com/${i}.xml`;
    }

    it('allows 50,000 sitemaps, not counting skipped ones', async () => {
      const urls = [...urlsFor(MAX_SITEMAPS_PER_INDEX)];
      await writeIndex(urls, THROW);
      const { warnings, sitemaps } = await writeIndex(
        ['not a url', ...urls],
        WARN
      );
      assert.strictEqual(sitemaps, MAX_SITEMAPS_PER_INDEX);
      assert.strictEqual(warnings.length, 1);
      assert.match(warnings[0], /not a url/);
    });

    it('reports more than 50,000 sitemaps once', async () => {
      const count = MAX_SITEMAPS_PER_INDEX + 10;
      await assert.rejects(
        writeIndex(urlsFor(MAX_SITEMAPS_PER_INDEX + 1), THROW),
        /50000 sitemaps/
      );
      const warned = await writeIndex(urlsFor(count), WARN);
      assert.strictEqual(warned.sitemaps, count);
      assert.strictEqual(warned.warnings.length, 1);
      assert.match(warned.warnings[0], /50000 sitemaps/);
      const { sitemaps, warnings } = await writeIndex(urlsFor(count), SILENT);
      assert.strictEqual(sitemaps, count);
      assert.deepStrictEqual(warnings, []);
    });

    it('refuses every sitemap over the limit if a subclass ignores the error', async () => {
      const errors: string[] = [];
      class Collector extends SitemapIndexStream {
        _transform(
          item: IndexItem | string,
          encoding: string,
          callback: TransformCallback
        ): void {
          super._transform(item, encoding, (err) => {
            if (err) errors.push(err.message);
            callback();
          });
        }
      }
      const urls = Array<string>(MAX_SITEMAPS_PER_INDEX + 3).fill(
        'https://example.com/a.xml'
      );
      const xml = await streamToPromise(
        Readable.from(urls).pipe(new Collector({ level: THROW }))
      );
      assert.strictEqual(
        xml.toString().split('<sitemap>').length - 1,
        MAX_SITEMAPS_PER_INDEX
      );
      assert.strictEqual(errors.length, 3);
    });

    it('reports an index over 52,428,800 bytes once', async () => {
      const { bytes: emptyBytes } = await writeIndex([], THROW);
      const urlOfEntry = (bytes: number): string =>
        'https://example.com/é'.padEnd(
          bytes - Buffer.byteLength('<sitemap><loc></loc></sitemap>') - 5,
          'x'
        );
      function* urlsFilling(total: number): Generator<string> {
        let left = total - emptyBytes;
        for (; left > 2000; left -= 1900) yield urlOfEntry(1900);
        yield urlOfEntry(left);
      }

      const full = await writeIndex(urlsFilling(MAX_SITEMAP_BYTES), THROW);
      assert.strictEqual(full.bytes, MAX_SITEMAP_BYTES);
      await assert.rejects(
        writeIndex(urlsFilling(MAX_SITEMAP_BYTES + 1), THROW),
        /52428800 bytes/
      );
      const over = MAX_SITEMAP_BYTES + 10_000;
      const warned = await writeIndex(urlsFilling(over), WARN);
      assert.strictEqual(warned.bytes, over);
      assert.strictEqual(warned.warnings.length, 1);
      assert.match(warned.warnings[0], /52428800 bytes/);
    });
  });

  it('build sitemap index with lastmodISO', async () => {
    const expectedResult =
      xmlDef +
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      '<sitemap>' +
      '<loc>https://test.com/s1.xml</loc>' +
      '<lastmod>2018-11-26T00:00:00.000Z</lastmod>' +
      '</sitemap>' +
      '<sitemap>' +
      '<loc>https://test.com/s2.xml</loc>' +
      '<lastmod>2018-11-27T00:00:00.000Z</lastmod>' +
      '</sitemap>' +
      '<sitemap>' +
      '<loc>https://test.com/s3.xml</loc>' +
      '</sitemap>' +
      '</sitemapindex>';
    const smis = new SitemapIndexStream();
    smis.write({
      url: 'https://test.com/s1.xml',
      lastmod: '2018-11-26',
    });

    smis.write({
      url: 'https://test.com/s2.xml',
      lastmod: '2018-11-27',
    });

    smis.write({
      url: 'https://test.com/s3.xml',
    });
    smis.end();
    const result = await streamToPromise(smis);

    assert.strictEqual(result.toString(), expectedResult);
  });

  it('build sitemap index with lastmodDateOnly', async () => {
    const expectedResult =
      xmlDef +
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      '<sitemap>' +
      '<loc>https://test.com/s1.xml</loc>' +
      '<lastmod>2018-11-26</lastmod>' +
      '</sitemap>' +
      '<sitemap>' +
      '<loc>https://test.com/s2.xml</loc>' +
      '<lastmod>2018-11-27</lastmod>' +
      '</sitemap>' +
      '<sitemap>' +
      '<loc>https://test.com/s3.xml</loc>' +
      '</sitemap>' +
      '</sitemapindex>';
    const smis = new SitemapIndexStream({ lastmodDateOnly: true });
    smis.write({
      url: 'https://test.com/s1.xml',
      lastmod: '2018-11-26T00:00:00.000Z',
    });

    smis.write({
      url: 'https://test.com/s2.xml',
      lastmod: '2018-11-27T00:00:00.000Z',
    });

    smis.write({
      url: 'https://test.com/s3.xml',
    });
    smis.end();
    const result = await streamToPromise(smis);

    assert.strictEqual(result.toString(), expectedResult);
  });
});

describe('sitemapAndIndex', () => {
  describe('validation', () => {
    it('should throw error if limit is below minimum', () => {
      assert.throws(() => {
        new SitemapAndIndexStream({
          limit: 0,
          getSitemapStream: () => {
            const sm = new SitemapStream();
            const ws = createWriteStream(devNull);
            sm.pipe(ws);
            return ['https://example.com/sitemap.xml', sm, ws];
          },
        });
      }, InvalidLimitError);
    });

    it('should throw error if limit is above maximum', () => {
      assert.throws(() => {
        new SitemapAndIndexStream({
          limit: 50001,
          getSitemapStream: () => {
            const sm = new SitemapStream();
            const ws = createWriteStream(devNull);
            sm.pipe(ws);
            return ['https://example.com/sitemap.xml', sm, ws];
          },
        });
      }, InvalidLimitError);
    });

    for (const limit of [1.5, NaN]) {
      it(`should throw error if limit is ${limit}`, () => {
        assert.throws(() => {
          new SitemapAndIndexStream({
            limit,
            getSitemapStream: () => {
              throw new Error('not reached');
            },
          });
        }, InvalidLimitError);
      });
    }

    it('should emit error if getSitemapStream returns non-array', async () => {
      const sms = new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: () => {
          return 'not an array' as unknown as [
            string,
            SitemapStream,
            WriteStream,
          ];
        },
      });

      const errorPromise = new Promise((resolve) => {
        sms.on('error', resolve);
      });

      sms.write('https://1.example.com/a');
      sms.end();

      const error = await errorPromise;
      assert.ok(error instanceof Error);
      assert.ok(
        (error as Error).message.includes('must return a 3-element array')
      );
    });

    it('should emit error if getSitemapStream returns wrong array length', async () => {
      const sms = new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: () => {
          return [
            'https://example.com/sitemap.xml',
            new SitemapStream(),
          ] as unknown as [string, SitemapStream, WriteStream];
        },
      });

      const errorPromise = new Promise((resolve) => {
        sms.on('error', resolve);
      });

      sms.write('https://1.example.com/a');
      sms.end();

      const error = await errorPromise;
      assert.ok(error instanceof Error);
      assert.ok(
        (error as Error).message.includes('must return a 3-element array')
      );
    });

    it('should emit error if getSitemapStream returns invalid IndexItem', async () => {
      const sms = new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: () => {
          const sm = new SitemapStream();
          const ws = createWriteStream(devNull);
          sm.pipe(ws);
          return [null as unknown as string, sm, ws];
        },
      });

      const errorPromise = new Promise((resolve) => {
        sms.on('error', resolve);
      });

      sms.write('https://1.example.com/a');
      sms.end();

      const error = await errorPromise;
      assert.ok(error instanceof Error);
      assert.ok(
        (error as Error).message.includes(
          'IndexItem or string as the first element'
        )
      );
    });

    it('should emit error if getSitemapStream returns invalid SitemapStream', async () => {
      const sms = new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: () => {
          const ws = createWriteStream(devNull);
          return [
            'https://example.com/sitemap.xml',
            null as unknown as SitemapStream,
            ws,
          ];
        },
      });

      const errorPromise = new Promise((resolve) => {
        sms.on('error', resolve);
      });

      sms.write('https://1.example.com/a');
      sms.end();

      const error = await errorPromise;
      assert.ok(error instanceof Error);
      assert.ok(
        (error as Error).message.includes('SitemapStream as the second element')
      );
    });

    it('should emit error if getSitemapStream returns invalid Writable', async () => {
      const sms = new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: () => {
          const sm = new SitemapStream();
          return [
            'https://example.com/sitemap.xml',
            sm,
            'not a stream' as unknown as WriteStream,
          ];
        },
      });

      const errorPromise = new Promise((resolve) => {
        sms.on('error', resolve);
      });

      sms.write('https://1.example.com/a');
      sms.end();

      const error = await errorPromise;
      assert.ok(error instanceof Error);
      assert.ok(
        (error as Error).message.includes(
          'Writable or undefined as the third element'
        )
      );
    });

    it('should emit error if getSitemapStream throws', async () => {
      const sms = new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: () => {
          throw new Error('callback error');
        },
      });

      const errorPromise = new Promise((resolve) => {
        sms.on('error', resolve);
      });

      sms.write('https://1.example.com/a');
      sms.end();

      const error = await errorPromise;
      assert.ok(error instanceof Error);
      assert.ok(
        (error as Error).message.includes(
          'getSitemapStream callback threw an error'
        )
      );
      assert.ok((error as Error).message.includes('callback error'));
      assert.ok((error as Error).cause instanceof Error);
    });
  });

  let targetFolder: string;

  beforeEach(() => {
    targetFolder = mkdtempSync(join(tmpdir(), 'sitemap-index-'));
  });

  afterEach(() => {
    rmSync(targetFolder, { recursive: true, force: true });
  });

  it('writes both a sitemap and index', async () => {
    const baseURL = 'https://example.com/sub/';

    const sms = new SitemapAndIndexStream({
      limit: 1,
      getSitemapStream: (i: number): [string, SitemapStream, WriteStream] => {
        const sm = new SitemapStream();
        const path = `./sitemap-${i}.xml`;

        const outputStream = createWriteStream(resolve(targetFolder, path));

        outputStream.on('error', (err) => {
          sm.emit('error', err);
        });

        const ws = sm.pipe(outputStream);
        return [new URL(path, baseURL).toString(), sm, ws];
      },
    });
    sms.write('https://1.example.com/a');
    sms.write('https://2.example.com/a');
    sms.write('https://3.example.com/a');
    sms.write('https://4.example.com/a');
    sms.end();
    const index = (await streamToPromise(sms)).toString();
    assert.ok(index.includes(`${baseURL}sitemap-0`));
    assert.ok(index.includes(`${baseURL}sitemap-1`));
    assert.ok(index.includes(`${baseURL}sitemap-2`));
    assert.ok(index.includes(`${baseURL}sitemap-3`));
    assert.ok(!index.includes(`${baseURL}sitemap-4`));
    assert.ok(existsSync(resolve(targetFolder, `./sitemap-0.xml`)));
    assert.ok(existsSync(resolve(targetFolder, `./sitemap-1.xml`)));
    assert.ok(existsSync(resolve(targetFolder, `./sitemap-2.xml`)));
    assert.ok(existsSync(resolve(targetFolder, `./sitemap-3.xml`)));
    assert.ok(!existsSync(resolve(targetFolder, `./sitemap-4.xml`)));
    const xml = await streamToPromise(
      createReadStream(resolve(targetFolder, `./sitemap-0.xml`))
    );
    assert.ok(xml.toString().includes('https://1.example.com/a'));
  });

  it('propagates error from sitemap stream that cannot be written', async () => {
    const baseURL = 'https://example.com/sub/';

    const sms = new SitemapAndIndexStream({
      limit: 1,
      getSitemapStream: (i: number): [string, SitemapStream, WriteStream] => {
        const sm = new SitemapStream();
        const path = `./sitemap-${i}.xml`;

        const outputStream = createWriteStream(
          resolve(join(targetFolder, 'does', 'not', 'exist'), path)
        );

        outputStream.on('error', (err) => {
          sm.emit('error', err);
        });

        const ws = sm.pipe(outputStream);
        return [new URL(path, baseURL).toString(), sm, ws];
      },
    });
    sms.write('https://1.example.com/a');
    sms.write('https://2.example.com/a');
    sms.write('https://3.example.com/a');
    sms.write('https://4.example.com/a');
    sms.end();
    await assert.rejects(
      finished(sms),
      /ENOENT: no such file or directory, open/
    );

    assert.ok(
      !existsSync(
        resolve(join(targetFolder, 'does', 'not', 'exist'), `./sitemap-0.xml`)
      )
    );
  });

  describe('sitemap rotation', () => {
    it('errors instead of throwing when a write within the current sitemap throws', async () => {
      const sms = new SitemapAndIndexStream({
        limit: 10,
        getSitemapStream: (i: number): [string, SitemapStream, WriteStream] => {
          const sm = new SitemapStream();
          let writes = 0;
          const write = sm.write.bind(sm);
          sm.write = ((...args: Parameters<typeof write>): boolean => {
            if (++writes === 2) {
              throw new Error('write failed');
            }
            return write(...args);
          }) as typeof sm.write;
          const ws = createWriteStream(devNull);
          sm.pipe(ws);
          return [`https://example.com/sitemap-${i}.xml`, sm, ws];
        },
      });
      sms.resume();
      sms.write('https://1.example.com/a');
      sms.write('https://1.example.com/b');
      sms.end();

      await assert.rejects(finished(sms), /write failed/);
    });

    it('errors instead of rejecting unhandled when the next sitemap write throws', async () => {
      const sms = new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: (i: number): [string, SitemapStream, WriteStream] => {
          const sm = new SitemapStream();
          if (i === 1) {
            sm.write = (): boolean => {
              throw new Error('write failed');
            };
          }
          const ws = createWriteStream(devNull);
          sm.pipe(ws);
          return [`https://example.com/sitemap-${i}.xml`, sm, ws];
        },
      });
      sms.resume();
      sms.write('https://1.example.com/a');
      sms.write('https://2.example.com/a');
      sms.end();

      await assert.rejects(finished(sms), /write failed/);
    });

    for (const position of ['first', 'second']) {
      it(`fails once on a bad ${position} item without hanging`, async () => {
        const sms = new SitemapAndIndexStream({
          limit: 10,
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            const sm = new SitemapStream();
            const ws = createWriteStream(devNull);
            sm.pipe(ws);
            return [`https://example.com/sitemap-${i}.xml`, sm, ws];
          },
        });
        const errors: Error[] = [];
        sms.on('error', (err) => errors.push(err));
        sms.resume();
        if (position === 'second') {
          sms.write('https://1.example.com/a');
        }
        sms.write('/relative');
        sms.end();

        await assert.rejects(finished(sms), /Invalid URL/);
        assert.strictEqual(errors.length, 1);
      });
    }

    function targetDestroyedOnFirstWrite(): WriteStream {
      return new Writable({
        write(_chunk, _encoding, callback): void {
          this.destroy();
          callback();
        },
      }) as unknown as WriteStream;
    }

    it(
      'errors instead of hanging when a sitemap target is destroyed before rotation',
      { timeout: 2000 },
      async () => {
        const sms = new SitemapAndIndexStream({
          limit: 1,
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            const sm = new SitemapStream();
            const ws =
              i === 0
                ? targetDestroyedOnFirstWrite()
                : createWriteStream(devNull);
            sm.pipe(ws);
            return [`https://example.com/sitemap-${i}.xml`, sm, ws];
          },
        });
        sms.resume();
        sms.write('https://1.example.com/a');
        sms.write('https://2.example.com/a');
        sms.end();

        await assert.rejects(finished(sms), {
          code: 'ERR_STREAM_PREMATURE_CLOSE',
        });
      }
    );

    it(
      'errors instead of hanging when the last sitemap target is destroyed',
      { timeout: 2000 },
      async () => {
        const sms = new SitemapAndIndexStream({
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            const sm = new SitemapStream();
            const ws = targetDestroyedOnFirstWrite();
            sm.pipe(ws);
            return [`https://example.com/sitemap-${i}.xml`, sm, ws];
          },
        });
        sms.resume();
        sms.write('https://1.example.com/a');
        sms.end();

        await assert.rejects(finished(sms), {
          code: 'ERR_STREAM_PREMATURE_CLOSE',
        });
      }
    );

    for (const [position, urls] of [
      ['last', ['https://1.example.com/a']],
      ['rotating', ['https://1.example.com/a', 'https://2.example.com/a']],
    ] as const) {
      it(
        `errors when the ${position} sitemap target is destroyed after end() but before it is written`,
        { timeout: 2000 },
        async () => {
          let sitemaps = 0;
          let endedWhenDestroyed: boolean | undefined;
          const sms = new SitemapAndIndexStream({
            limit: 1,
            getSitemapStream: (
              i: number
            ): [string, SitemapStream, WriteStream] => {
              sitemaps++;
              const sm = new SitemapStream();
              const ws = createWriteStream(devNull);
              ws.once('open', () => {
                endedWhenDestroyed = ws.writableEnded && !ws.writableFinished;
                ws.destroy();
              });
              sm.pipe(ws);
              return [`https://example.com/sitemap-${i}.xml`, sm, ws];
            },
          });
          sms.resume();
          urls.forEach((url) => sms.write(url));
          if (position === 'last') sms.end();

          await assert.rejects(finished(sms), {
            code: 'ERR_STREAM_PREMATURE_CLOSE',
          });
          assert.equal(endedWhenDestroyed, true);
          assert.equal(sitemaps, 1);
        }
      );
    }

    it(
      'emits a sitemap error once and stops when a sitemap fails while closing',
      { timeout: 2000 },
      async () => {
        const sms = new SitemapAndIndexStream({
          limit: 1,
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            const sm = new SitemapStream();
            const ws = new Writable({
              write(_chunk, _encoding, callback): void {
                callback();
              },
              final(callback): void {
                callback(new Error('disk full'));
              },
            }) as unknown as WriteStream;
            ws.on('error', (err) => sm.emit('error', err));
            sm.pipe(ws);
            return [`https://example.com/sitemap-${i}.xml`, sm, ws];
          },
        });
        const errors: Error[] = [];
        sms.on('error', (err) => errors.push(err));
        sms.resume();
        sms.write('https://1.example.com/a');
        sms.write('https://2.example.com/a');
        sms.end();

        await assert.rejects(finished(sms), /disk full/);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(errors.length, 1);
        assert.equal(sms.destroyed, true);
      }
    );

    it(
      'emits a getSitemapStream failure once and stops',
      { timeout: 2000 },
      async () => {
        const sms = new SitemapAndIndexStream({
          limit: 1,
          getSitemapStream: () => {
            throw new Error('callback error');
          },
        });
        const errors: Error[] = [];
        sms.on('error', (err) => errors.push(err));
        sms.resume();
        sms.write('https://1.example.com/a');
        sms.end();

        await assert.rejects(finished(sms), /getSitemapStream callback threw/);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(errors.length, 1);
        assert.equal(sms.destroyed, true);
      }
    );

    it(
      'destroys the streams of a rejected getSitemapStream tuple',
      { timeout: 2000 },
      async () => {
        const sm = new SitemapStream();
        const ws = createWriteStream(devNull);
        sm.pipe(ws);
        const sms = new SitemapAndIndexStream({
          getSitemapStream: () =>
            ['', sm, ws] as unknown as [string, SitemapStream, WriteStream],
        });
        sms.on('error', () => undefined);
        sms.resume();
        sms.write('https://1.example.com/a');

        await assert.rejects(finished(sms), /IndexItem or string/);
        assert.equal(sm.destroyed, true);
        assert.equal(ws.destroyed, true);
      }
    );

    const rejectedIndexItems: [string, IndexItem | string, RegExp][] = [
      [
        'URL',
        'ftp://example.com/sitemap-0.xml',
        /Invalid URL in sitemap index/,
      ],
      [
        'lastmod',
        { url: 'https://example.com/sitemap-0.xml', lastmod: 'not a date' },
        /Invalid lastmod date in sitemap index/,
      ],
    ];
    for (const [field, indexItem, expectedError] of rejectedIndexItems) {
      it(
        `fails at ErrorLevel.THROW when the index rejects a sitemap ${field}`,
        { timeout: 2000 },
        async () => {
          let sm: SitemapStream | undefined;
          let ws: WriteStream | undefined;
          const sms = new SitemapAndIndexStream({
            level: ErrorLevel.THROW,
            getSitemapStream: (): [
              IndexItem | string,
              SitemapStream,
              WriteStream,
            ] => {
              sm = new SitemapStream();
              ws = createWriteStream(devNull);
              sm.pipe(ws);
              return [indexItem, sm, ws];
            },
          });
          const output: string[] = [];
          sms.on('data', (chunk: string) => output.push(chunk));
          sms.on('error', () => undefined);
          sms.write('https://1.example.com/a');

          await assert.rejects(finished(sms), expectedError);
          assert.equal(sm?.destroyed, true);
          assert.equal(ws?.destroyed, true);
          assert.doesNotMatch(output.join(''), /<sitemap>/);
        }
      );
    }

    const unlistable: [string, IndexItem | string][] = [
      ['is a path', '/sitemap-0.xml'],
      [
        'passes 2,048 characters once escaped',
        `https://example.com/${'日'.repeat(300)}.xml`,
      ],
      ['is missing', { url: '' }],
    ];
    for (const level of [ErrorLevel.WARN, ErrorLevel.SILENT]) {
      for (const [problem, indexItem] of unlistable) {
        it(
          `fails at ErrorLevel.${level} when a sitemap URL ${problem}`,
          { timeout: 2000 },
          async () => {
            let sm: SitemapStream | undefined;
            const sms = new SitemapAndIndexStream({
              level,
              logger: false,
              getSitemapStream: (): [
                IndexItem | string,
                SitemapStream,
                WriteStream,
              ] => {
                sm = new SitemapStream();
                return [indexItem, sm, sm.pipe(createWriteStream(devNull))];
              },
            });
            sms.on('error', () => undefined);
            sms.resume();
            sms.end('https://1.example.com/a');

            await assert.rejects(finished(sms), /URL/);
            assert.equal(sm?.destroyed, true);
          }
        );
      }
    }

    for (const level of [ErrorLevel.WARN, ErrorLevel.SILENT]) {
      it(
        `lists the sitemap without its invalid lastmod at ErrorLevel.${level}`,
        { timeout: 2000 },
        async () => {
          const warnings: unknown[][] = [];
          const sms = new SitemapAndIndexStream({
            level,
            logger: (_level, ...message) => warnings.push(message),
            getSitemapStream: (): [IndexItem, SitemapStream, WriteStream] => {
              const sm = new SitemapStream();
              const ws = createWriteStream(devNull);
              sm.pipe(ws);
              return [
                {
                  url: 'https://example.com/sitemap-0.xml',
                  lastmod: 'not a date',
                },
                sm,
                ws,
              ];
            },
          });
          const output: string[] = [];
          sms.on('data', (chunk: string) => output.push(chunk));
          sms.write('https://1.example.com/a');
          sms.end();

          await finished(sms);
          const index = output.join('');
          assert.match(
            index,
            /<sitemap><loc>https:\/\/example\.com\/sitemap-0\.xml<\/loc><\/sitemap>/
          );
          assert.doesNotMatch(index, /<lastmod>/);
          assert.equal(warnings.length, level === ErrorLevel.WARN ? 1 : 0);
        }
      );
    }

    it(
      'leaves the closed sitemap alone when the next getSitemapStream fails',
      { timeout: 2000 },
      async () => {
        const firstSitemapErrors: Error[] = [];
        const sms = new SitemapAndIndexStream({
          limit: 1,
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            if (i > 0) {
              throw new Error('callback error');
            }
            const sm = new SitemapStream();
            sm.on('error', (err) => firstSitemapErrors.push(err));
            const ws = createWriteStream(devNull);
            sm.pipe(ws);
            return [`https://example.com/sitemap-${i}.xml`, sm, ws];
          },
        });
        const errors: Error[] = [];
        sms.on('error', (err) => errors.push(err));
        sms.resume();
        sms.write('https://1.example.com/a');
        sms.write('https://2.example.com/a');
        sms.end();

        await assert.rejects(finished(sms), /getSitemapStream callback threw/);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(errors.length, 1);
        assert.deepEqual(firstSitemapErrors, []);
      }
    );

    it(
      'does not start another sitemap after being destroyed mid-rotation',
      { timeout: 2000 },
      async () => {
        let releaseFirstTarget = (): void => undefined;
        const requested: number[] = [];
        const sms = new SitemapAndIndexStream({
          limit: 1,
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            requested.push(i);
            const sm = new SitemapStream();
            const ws = new Writable({
              write(_chunk, _encoding, callback): void {
                callback();
              },
              final(callback): void {
                if (i === 0) {
                  releaseFirstTarget = () => callback();
                } else {
                  callback();
                }
              },
            }) as unknown as WriteStream;
            sm.pipe(ws);
            return [`https://example.com/sitemap-${i}.xml`, sm, ws];
          },
        });
        sms.on('error', () => undefined);
        sms.resume();
        sms.write('https://1.example.com/a');
        sms.write('https://2.example.com/a');

        await new Promise((resolve) => setImmediate(resolve));
        sms.destroy();
        releaseFirstTarget();
        await new Promise((resolve) => setImmediate(resolve));

        assert.deepEqual(requested, [0]);
      }
    );

    it(
      'errors instead of hanging when a sitemap target is destroyed mid-sitemap',
      { timeout: 2000 },
      async () => {
        const sms = new SitemapAndIndexStream({
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            const sm = new SitemapStream();
            const ws = targetDestroyedOnFirstWrite();
            sm.pipe(ws);
            return [`https://example.com/sitemap-${i}.xml`, sm, ws];
          },
        });
        sms.resume();
        for (let i = 0; i < 2000; i++) {
          sms.write(`https://example.com/${i}`);
        }

        await assert.rejects(finished(sms), {
          code: 'ERR_STREAM_PREMATURE_CLOSE',
        });
      }
    );

    it(
      'destroys itself with the error when a sitemap target fails while open',
      { timeout: 2000 },
      async () => {
        const sms = new SitemapAndIndexStream({
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            const sm = new SitemapStream();
            const ws = createWriteStream(
              join(tmpdir(), 'no-such-dir-for-sitemap-tests', `sitemap-${i}`)
            );
            sm.pipe(ws);
            return [`https://example.com/sitemap-${i}.xml`, sm, ws];
          },
        });
        sms.resume();
        sms.write('https://1.example.com/a');

        await assert.rejects(finished(sms), { code: 'ENOENT' });
      }
    );

    it(
      'destroys the current sitemap and its target when destroyed',
      { timeout: 2000 },
      async () => {
        let sitemap: SitemapStream | undefined;
        let target: WriteStream | undefined;
        const sms = new SitemapAndIndexStream({
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            sitemap = new SitemapStream();
            target = createWriteStream(devNull);
            sitemap.pipe(target);
            return [`https://example.com/sitemap-${i}.xml`, sitemap, target];
          },
        });
        sms.resume();
        sms.write('https://1.example.com/a');
        await new Promise((resolve) => setImmediate(resolve));

        sms.destroy();

        assert.equal(sitemap?.destroyed, true);
        assert.equal(target?.destroyed, true);
      }
    );

    it('reports an error from a sitemap that it has finished with', async () => {
      const sitemaps: SitemapStream[] = [];
      const sms = new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: (i) => {
          const sitemap = new SitemapStream();
          sitemaps.push(sitemap);
          const file = sitemap.pipe(createWriteStream(devNull));
          return [`https://example.com/sitemap-${i}.xml`, sitemap, file];
        },
      });
      const failed = assert.rejects(finished(sms.resume()), /late failure/);
      sms.write('https://example.com/a');
      await promisify(sms.write.bind(sms) as SitemapWrite)(
        'https://example.com/b'
      );
      assert.strictEqual(sitemaps.length, 2);
      sitemaps[0].emit('error', new Error('late failure'));
      await failed;
    });

    it('removes its listeners from each write stream once it has finished', async () => {
      const targets: WriteStream[] = [];
      const sms = new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: (i: number): [string, SitemapStream, WriteStream] => {
          const sm = new SitemapStream();
          const ws = createWriteStream(devNull);
          sm.pipe(ws);
          targets.push(ws);
          return [`https://example.com/sitemap-${i}.xml`, sm, ws];
        },
      });
      sms.resume();
      sms.write('https://1.example.com/a');
      sms.write('https://2.example.com/a');
      sms.end();
      await finished(sms);

      assert.equal(targets.length, 2);
      for (const ws of targets) {
        for (const event of ['finish', 'close', 'end', 'error']) {
          assert.equal(ws.listenerCount(event), 0, `${event} listeners left`);
        }
      }
    });
  });

  it('applies hostname to the index and not to the pages', async () => {
    const file = resolve(targetFolder, 'sitemap-0.xml');
    const sms = new SitemapAndIndexStream({
      hostname: 'https://example.com/sub/',
      level: ErrorLevel.THROW,
      getSitemapStream: () => {
        const sitemap = new SitemapStream({ hostname: 'https://example.net' });
        return [
          'sitemap-0.xml',
          sitemap,
          sitemap.pipe(createWriteStream(file)),
        ];
      },
    });
    sms.end({ url: '/page' });
    const index = (await streamToPromise(sms)).toString();
    assert.ok(
      index.includes('<loc>https://example.com/sub/sitemap-0.xml</loc>')
    );
    const sitemap = readFileSync(file, 'utf8');
    assert.ok(sitemap.includes('<loc>https://example.net/page</loc>'));
  });

  it('reports an index over 52,428,800 bytes once', async () => {
    const xmlBytesPerURL = 10_000;
    const url = `https://example.com/${'&'.repeat(xmlBytesPerURL / '&amp;'.length)}`;
    const count = Math.ceil(LIMITS.MAX_SITEMAP_BYTES / xmlBytesPerURL) + 10;
    const writeIndex = (level: ErrorLevel, logger?: Logger) =>
      pipeline(
        Readable.from(Array<string>(count).fill('https://example.com/page')),
        new SitemapAndIndexStream({
          level,
          logger,
          limit: 1,
          getSitemapStream: (i) => {
            const file = createWriteStream(devNull);
            const sitemap = new SitemapStream();
            sitemap.pipe(file);
            return [`${url}${i}`, sitemap, file];
          },
        }),
        createWriteStream(devNull)
      );
    await assert.rejects(writeIndex(ErrorLevel.THROW), /52428800 bytes/);
    const warnings: string[] = [];
    await writeIndex(ErrorLevel.WARN, (_level, message) =>
      warnings.push(message)
    );
    assert.strictEqual(warnings.length, 1);
    assert.match(warnings[0], /52428800 bytes/);
  });

  it('writes to index file', async () => {
    const baseURL = 'https://example.com/sub/';

    const sms = new SitemapAndIndexStream({
      limit: 2,
      getSitemapStream: (i: number): [string, SitemapStream, WriteStream] => {
        const sm = new SitemapStream();
        const path = `./sitemap-${i}.xml`;

        const outputStream = createWriteStream(resolve(targetFolder, path));

        outputStream.on('error', (err) => {
          sm.emit('error', err);
        });

        const ws = sm.pipe(outputStream);
        return [new URL(path, baseURL).toString(), sm, ws];
      },
    });

    const indexStream = createWriteStream(
      resolve(targetFolder, `./sitemap-index.xml`)
    );
    sms.pipe(indexStream);
    await writeData(sms, 'https://1.example.com/a');
    await writeData(sms, 'https://2.example.com/a');
    await writeData(sms, 'https://3.example.com/a');
    sms.end();
    await finished(sms);
    await finished(indexStream);

    assert.ok(existsSync(resolve(targetFolder, `./sitemap-index.xml`)));
    assert.ok(existsSync(resolve(targetFolder, `./sitemap-0.xml`)));
    assert.ok(existsSync(resolve(targetFolder, `./sitemap-1.xml`)));
    assert.ok(!existsSync(resolve(targetFolder, `./sitemap-2.xml`)));

    const sitemap0 = await streamToPromise(
      createReadStream(resolve(targetFolder, `./sitemap-0.xml`))
    );
    assert.ok(sitemap0.toString().includes('https://1.example.com/a'));

    const sitemap1 = await streamToPromise(
      createReadStream(resolve(targetFolder, `./sitemap-1.xml`))
    );
    assert.ok(sitemap1.toString().includes('https://3.example.com/a'));

    const indexText = readFileSync(
      resolve(targetFolder, `./sitemap-index.xml`),
      'utf-8'
    );
    assert.ok(indexText.includes(`${baseURL}sitemap-0`));
    assert.ok(indexText.includes(`${baseURL}sitemap-1`));
    assert.ok(!indexText.includes(`${baseURL}sitemap-2`));
  });

  it('does not hang if last sitemap is filled', async () => {
    const baseURL = 'https://example.com/sub/';

    const sms = new SitemapAndIndexStream({
      limit: 2,
      getSitemapStream: (i: number): [string, SitemapStream, WriteStream] => {
        const sm = new SitemapStream();
        const path = `./sitemap-${i}.xml`;

        const outputStream = createWriteStream(resolve(targetFolder, path));

        outputStream.on('error', (err) => {
          sm.emit('error', err);
        });

        const ws = sm.pipe(outputStream);
        return [new URL(path, baseURL).toString(), sm, ws];
      },
    });

    const indexStream = createWriteStream(
      resolve(targetFolder, `./sitemap-index.xml`)
    );
    sms.pipe(indexStream);
    await writeData(sms, 'https://1.example.com/a');
    await writeData(sms, 'https://2.example.com/a');
    sms.end();
    await finished(sms);
    await finished(indexStream);

    assert.ok(existsSync(resolve(targetFolder, `./sitemap-index.xml`)));
    assert.ok(existsSync(resolve(targetFolder, `./sitemap-0.xml`)));
    assert.ok(!existsSync(resolve(targetFolder, `./sitemap-1.xml`)));

    const sitemap0Raw = readFileSync(
      resolve(targetFolder, `./sitemap-0.xml`),
      'utf-8'
    );
    assert.ok(sitemap0Raw.includes('https://1.example.com/a'));
    assert.ok(sitemap0Raw.includes('https://2.example.com/a'));
    assert.ok(!sitemap0Raw.includes('https://3.example.com/a'));

    const sitemap0 = await streamToPromise(
      createReadStream(resolve(targetFolder, `./sitemap-0.xml`))
    );
    assert.ok(sitemap0.toString().includes('https://1.example.com/a'));

    const indexText = readFileSync(
      resolve(targetFolder, `./sitemap-index.xml`),
      'utf-8'
    );
    assert.ok(indexText.includes(`${baseURL}sitemap-0`));
    assert.ok(!indexText.includes(`${baseURL}sitemap-1`));
  });

  it('deterministically finishes writing each sitemap file before creating a new one', async () => {
    const baseURL = 'https://example.com/sub/';

    const sms = new SitemapAndIndexStream({
      limit: 5000,
      getSitemapStream: (i: number): [string, SitemapStream, WriteStream] => {
        const sm = new SitemapStream();
        const path = `./sitemap-${i}.xml`;

        const outputStream = createWriteStream(resolve(targetFolder, path));

        outputStream.on('error', (err) => {
          sm.emit('error', err);
        });

        const ws = sm.pipe(outputStream);
        return [new URL(path, baseURL).toString(), sm, ws];
      },
    });

    const indexStream = createWriteStream(
      resolve(targetFolder, `./sitemap-index.xml`)
    );
    sms.pipe(indexStream);
    for (let i = 0; i < 5000; i++) {
      sms.write(`https://1.example.com/a${i}`);
    }
    for (let i = 0; i < 5000; i++) {
      sms.write(`https://2.example.com/a${i}`);
    }
    for (let i = 0; i < 1; i++) {
      sms.write(`https://3.example.com/a${i}`);
    }
    sms.end();
    await finished(sms);
    await finished(indexStream);

    assert.ok(existsSync(resolve(targetFolder, `./sitemap-index.xml`)));
    assert.ok(existsSync(resolve(targetFolder, `./sitemap-0.xml`)));
    assert.ok(existsSync(resolve(targetFolder, `./sitemap-1.xml`)));
    assert.ok(existsSync(resolve(targetFolder, `./sitemap-2.xml`)));
    assert.ok(!existsSync(resolve(targetFolder, `./sitemap-3.xml`)));

    const sitemap0Raw = readFileSync(
      resolve(targetFolder, `./sitemap-0.xml`),
      'utf-8'
    );
    assert.ok(sitemap0Raw.includes('</urlset>'));
    assert.ok(sitemap0Raw.includes('https://1.example.com/a0'));
    assert.ok(sitemap0Raw.includes('https://1.example.com/a4999'));
    assert.ok(sitemap0Raw.includes('</urlset>'));

    const sitemap1Raw = readFileSync(
      resolve(targetFolder, `./sitemap-1.xml`),
      'utf-8'
    );
    assert.ok(sitemap1Raw.includes('</urlset>'));
    assert.ok(sitemap1Raw.includes('https://2.example.com/a0'));
    assert.ok(sitemap1Raw.includes('https://2.example.com/a4999'));
    assert.ok(sitemap1Raw.includes('</urlset>'));

    const sitemap2Raw = readFileSync(
      resolve(targetFolder, `./sitemap-2.xml`),
      'utf-8'
    );
    assert.ok(sitemap2Raw.includes('</urlset>'));
    assert.ok(sitemap2Raw.includes('https://3.example.com/a0'));
    assert.ok(sitemap2Raw.includes('</urlset>'));
    assert.ok(!sitemap2Raw.includes('https://3.example.com/a1'));

    const indexText = readFileSync(
      resolve(targetFolder, `./sitemap-index.xml`),
      'utf-8'
    );
    assert.ok(indexText.includes('<sitemapindex'));
    assert.ok(indexText.includes(`${baseURL}sitemap-0`));
    assert.ok(indexText.includes(`${baseURL}sitemap-1`));
    assert.ok(indexText.includes(`${baseURL}sitemap-2`));
    assert.ok(indexText.includes('</sitemapindex>'));
    assert.ok(!indexText.includes(`${baseURL}sitemap-3`));
  });

  it('writes index if no items written at all', async () => {
    const baseURL = 'https://example.com/sub/';

    const sms = new SitemapAndIndexStream({
      limit: 2,
      getSitemapStream: (i: number): [string, SitemapStream, WriteStream] => {
        const sm = new SitemapStream();
        const path = `./sitemap-${i}.xml`;

        const outputStream = createWriteStream(resolve(targetFolder, path));

        outputStream.on('error', (err) => {
          sm.emit('error', err);
        });

        const ws = sm.pipe(outputStream);
        return [new URL(path, baseURL).toString(), sm, ws];
      },
    });

    const indexStream = createWriteStream(
      resolve(targetFolder, `./sitemap-index.xml`)
    );
    sms.pipe(indexStream);
    sms.end();
    await finished(sms);
    await finished(indexStream);

    assert.ok(existsSync(resolve(targetFolder, `./sitemap-index.xml`)));
    assert.ok(!existsSync(resolve(targetFolder, `./sitemap-0.xml`)));

    const indexText = readFileSync(
      resolve(targetFolder, `./sitemap-index.xml`),
      'utf-8'
    );
    assert.ok(indexText.includes(`<sitemapindex `));
    assert.ok(!indexText.includes(`${baseURL}sitemap-0`));
    assert.ok(!indexText.includes(`${baseURL}sitemap-1`));
    assert.ok(indexText.includes(`</sitemapindex>`));
    assert.ok(!indexText.includes(`${baseURL}sitemap-2`));
  });

  describe('byte size limit', () => {
    const LOCALES = [
      'az',
      'de',
      'es',
      'it',
      'hu',
      'nb',
      'pl',
      'pt',
      'ro',
      'fi',
    ];

    function* localizedEntries(count: number): Generator<SitemapItemLoose> {
      for (let i = 0; i < count; i++) {
        const path = `/sportsbook/sports/soccer/tournaments/category-${i}`;
        yield {
          url: `https://example.com/en${path}`,
          changefreq: EnumChangefreq.WEEKLY,
          priority: 0.5,
          links: LOCALES.map((lang) => ({
            lang,
            url: `https://example.com/${lang}${path}`,
          })),
        };
      }
    }

    async function writeEntriesToMemory(
      entries:
        | Iterable<SitemapItemLoose | string>
        | AsyncIterable<SitemapItemLoose | string>,
      options: {
        limit?: number;
        level?: ErrorLevel;
        logger?: (level: string, ...args: unknown[]) => void;
        makeSitemap?: (i: number) => SitemapStream;
      } = {}
    ): Promise<{
      index: string;
      sitemaps: Buffer[];
      indices: number[];
    }> {
      const sitemaps: Buffer[] = [];
      const indices: number[] = [];
      const sms = new SitemapAndIndexStream({
        limit: options.limit,
        level: options.level,
        logger: options.logger,
        getSitemapStream: (i: number): [string, SitemapStream, WriteStream] => {
          indices.push(i);
          const sm = options.makeSitemap
            ? options.makeSitemap(i)
            : new SitemapStream();
          const chunks: Buffer[] = [];
          const ws = new Writable({
            write(chunk, _enc, cb): void {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
              cb();
            },
            final(cb): void {
              sitemaps[i] = Buffer.concat(chunks);
              cb();
            },
          }) as unknown as WriteStream;
          sm.pipe(ws);
          return [`https://example.com/sitemap-${i}.xml`, sm, ws];
        },
      });
      const indexChunks: Buffer[] = [];
      const indexSink = new Writable({
        write(chunk, _enc, cb): void {
          indexChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          cb();
        },
      });
      await pipeline(Readable.from(entries), sms, indexSink);
      return {
        index: Buffer.concat(indexChunks).toString('utf8'),
        sitemaps,
        indices,
      };
    }

    it(
      'splits 45,000 URLs with 10 localized links into <= 50 MiB sitemaps with every URL once',
      { timeout: 30000 },
      async () => {
        const count = 45_000;
        const baseURL = 'https://example.com/sub/';
        const requested: number[] = [];
        const sms = new SitemapAndIndexStream({
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            requested.push(i);
            const sm = new SitemapStream();
            const file = `sitemap-${i}.xml`;
            const ws = createWriteStream(resolve(targetFolder, file));
            sm.pipe(ws);
            return [new URL(file, baseURL).toString(), sm, ws];
          },
        });
        const indexPath = resolve(targetFolder, 'sitemap-index.xml');
        await pipeline(
          Readable.from(localizedEntries(count)),
          sms,
          createWriteStream(indexPath)
        );

        const files = readdirSync(targetFolder)
          .filter((name) => /^sitemap-\d+\.xml$/.test(name))
          .sort();
        assert.ok(files.length > 1, `expected >1 sitemap, got ${files.length}`);
        assert.deepStrictEqual(
          requested,
          Array.from({ length: files.length }, (_, i) => i)
        );

        const indexXml = readFileSync(indexPath, 'utf8');
        const seen = new Uint8Array(count);
        let totalUrls = 0;

        for (const file of files) {
          assert.ok(
            indexXml.includes(`<loc>${baseURL}${file}</loc>`),
            `index missing ${file}`
          );
          const fullPath = resolve(targetFolder, file);
          const size = statSync(fullPath).size;
          assert.ok(
            size <= LIMITS.MAX_SITEMAP_BYTES,
            `${file} is ${size} bytes, exceeding ${LIMITS.MAX_SITEMAP_BYTES}`
          );
          const content = readFileSync(fullPath, 'utf8');
          for (const match of content.matchAll(
            /<loc>https:\/\/example\.com\/en\/sportsbook\/sports\/soccer\/tournaments\/category-(\d+)<\/loc>/g
          )) {
            const id = Number(match[1]);
            assert.strictEqual(seen[id], 0, `duplicate URL id ${id}`);
            seen[id] = 1;
            totalUrls++;
          }
        }

        assert.strictEqual(totalUrls, count);
      }
    );

    it('splits at the exact 52,428,800-byte boundary', async () => {
      const makeSitemap = () =>
        new SitemapStream({
          xslUrl: 'https://example.com/漢.xsl',
          lastmodDateOnly: true,
        });
      const probe = (
        await streamToPromise(
          Readable.from(['https://example.com/probe']).pipe(makeSitemap())
        )
      ).toString('utf8');
      const wrapperBytes =
        Buffer.byteLength(probe) -
        Buffer.byteLength('<url><loc>https://example.com/probe</loc></url>');
      const entryOverhead = Buffer.byteLength(
        '<url><loc>https://example.com/1</loc><lastmod>2024-01-02</lastmod><image:image><image:loc>https://example.com/a.jpg</image:loc><image:caption></image:caption></image:image></url>'
      );
      const halfPayload = Math.floor(
        (LIMITS.MAX_SITEMAP_BYTES - wrapperBytes - 2 * entryOverhead) / 2
      );
      const exactSecondPayload =
        LIMITS.MAX_SITEMAP_BYTES -
        wrapperBytes -
        2 * entryOverhead -
        halfPayload;

      const makeItem = (n: number, captionLen: number): SitemapItemLoose => ({
        url: `https://example.com/${n}`,
        lastmod: '2024-01-02T03:04:05.000Z',
        img: [
          {
            url: 'https://example.com/a.jpg',
            caption: 'a'.repeat(captionLen),
          },
        ],
      });

      const exactFit = await writeEntriesToMemory(
        [makeItem(1, halfPayload), makeItem(2, exactSecondPayload)],
        { makeSitemap }
      );
      assert.strictEqual(exactFit.sitemaps.length, 1);
      assert.strictEqual(exactFit.sitemaps[0].length, LIMITS.MAX_SITEMAP_BYTES);

      const oneByteOver = await writeEntriesToMemory(
        [makeItem(1, halfPayload), makeItem(2, exactSecondPayload + 1)],
        { makeSitemap }
      );
      assert.strictEqual(oneByteOver.sitemaps.length, 2);
      assert.ok(oneByteOver.sitemaps[0].length <= LIMITS.MAX_SITEMAP_BYTES);
      assert.ok(oneByteOver.sitemaps[1].length <= LIMITS.MAX_SITEMAP_BYTES);
      assert.deepStrictEqual(oneByteOver.indices, [0, 1]);
    });

    it('counts multibyte UTF-8 bytes accurately', async () => {
      const multibyteCaption = '漢'.repeat(9_000_000);
      const result = await writeEntriesToMemory([
        {
          url: 'https://example.com/1',
          img: [
            { url: 'https://example.com/1.jpg', caption: multibyteCaption },
          ],
        },
        {
          url: 'https://example.com/2',
          img: [
            { url: 'https://example.com/2.jpg', caption: multibyteCaption },
          ],
        },
      ]);
      assert.strictEqual(result.sitemaps.length, 2);
      for (const buf of result.sitemaps) {
        assert.ok(buf.length <= LIMITS.MAX_SITEMAP_BYTES);
      }
      assert.ok(result.sitemaps[0].toString('utf8').includes('example.com/1'));
      assert.ok(result.sitemaps[1].toString('utf8').includes('example.com/2'));
    });

    it('includes inline namespace declarations when xmlns turns a namespace off', async () => {
      const noNs = { news: false, xhtml: false, image: false, video: false };
      const probe = (
        await streamToPromise(
          Readable.from([
            {
              url: 'https://example.com/1',
              img: [{ url: 'https://example.com/a.jpg', caption: '' }],
            },
          ]).pipe(new SitemapStream({ xmlns: noNs }))
        )
      ).toString('utf8');
      assert.ok(
        probe.includes(
          '<url xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">'
        )
      );
      const inlineAttrBytes = Buffer.byteLength(
        ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'
      );
      const emptyProbe = (
        await streamToPromise(
          Readable.from([]).pipe(new SitemapStream({ xmlns: noNs }))
        )
      ).toString('utf8');
      const wrapperBytes = Buffer.byteLength(emptyProbe);
      const entryOverheadWithInline = Buffer.byteLength(probe) - wrapperBytes;

      const bytesOverLimit = 10;
      const totalCaptionBudget =
        LIMITS.MAX_SITEMAP_BYTES -
        wrapperBytes -
        2 * entryOverheadWithInline +
        bytesOverLimit;
      const half = Math.floor(totalCaptionBudget / 2);
      assert.ok(
        wrapperBytes +
          2 * (entryOverheadWithInline - inlineAttrBytes) +
          totalCaptionBudget <=
          LIMITS.MAX_SITEMAP_BYTES
      );

      const result = await writeEntriesToMemory(
        [
          {
            url: 'https://example.com/1',
            img: [
              { url: 'https://example.com/a.jpg', caption: 'a'.repeat(half) },
            ],
          },
          {
            url: 'https://example.com/2',
            img: [
              {
                url: 'https://example.com/a.jpg',
                caption: 'a'.repeat(totalCaptionBudget - half),
              },
            ],
          },
        ],
        {
          makeSitemap: () => new SitemapStream({ xmlns: noNs }),
        }
      );

      assert.strictEqual(result.sitemaps.length, 2);
      for (const buf of result.sitemaps) {
        assert.ok(buf.length <= LIMITS.MAX_SITEMAP_BYTES);
        assert.ok(
          buf
            .toString('utf8')
            .includes(
              '<url xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">'
            )
        );
      }
    });

    for (const level of [ErrorLevel.WARN, ErrorLevel.SILENT]) {
      it(`writes an oversized entry to its own sitemap at ErrorLevel.${level}`, async () => {
        const warnings: unknown[][] = [];
        const oversized: SitemapItemLoose = {
          url: 'https://example.com/huge',
          img: [
            {
              url: 'https://example.com/huge.jpg',
              caption: 'x'.repeat(LIMITS.MAX_SITEMAP_BYTES),
            },
          ],
        };
        const result = await writeEntriesToMemory(
          [
            'https://example.com/before',
            oversized,
            'https://example.com/after',
          ],
          {
            level,
            logger: (_lvl, ...msg) => warnings.push(msg),
          }
        );

        assert.strictEqual(result.sitemaps.length, 3);
        assert.deepStrictEqual(result.indices, [0, 1, 2]);
        assert.ok(result.sitemaps[0].toString('utf8').includes('/before'));
        assert.ok(!result.sitemaps[0].toString('utf8').includes('/huge'));
        assert.ok(result.sitemaps[1].toString('utf8').includes('/huge'));
        assert.ok(!result.sitemaps[1].toString('utf8').includes('/before'));
        assert.ok(!result.sitemaps[1].toString('utf8').includes('/after'));
        assert.ok(result.sitemaps[2].toString('utf8').includes('/after'));
        assert.ok(result.index.includes('sitemap-0.xml'));
        assert.ok(result.index.includes('sitemap-1.xml'));
        assert.ok(result.index.includes('sitemap-2.xml'));
        assert.strictEqual(warnings.length, level === ErrorLevel.WARN ? 1 : 0);
      });
    }

    for (const position of ['first', 'after a normal entry'] as const) {
      it(`fails at ErrorLevel.THROW on an oversized entry (${position})`, async () => {
        const oversized: SitemapItemLoose = {
          url: 'https://example.com/huge',
          img: [
            {
              url: 'https://example.com/huge.jpg',
              caption: 'x'.repeat(LIMITS.MAX_SITEMAP_BYTES),
            },
          ],
        };
        const entries: (SitemapItemLoose | string)[] =
          position === 'first'
            ? [oversized]
            : ['https://example.com/before', oversized];

        const sms = new SitemapAndIndexStream({
          level: ErrorLevel.THROW,
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            const sm = new SitemapStream();
            const ws = createWriteStream(devNull);
            sm.pipe(ws);
            return [`https://example.com/sitemap-${i}.xml`, sm, ws];
          },
        });
        const errors: Error[] = [];
        sms.on('error', (err) => errors.push(err));
        sms.resume();
        for (const entry of entries) {
          sms.write(entry);
        }
        sms.end();

        await assert.rejects(finished(sms), (err: Error) => {
          assert.ok(err instanceof RangeError);
          assert.match(err.message, /52428800/);
          return true;
        });
        assert.strictEqual(errors.length, 1);
      });
    }

    it('reports an invalid item once, even when it triggers a byte-size rotation', async () => {
      const errors: Error[] = [];
      const bigCaption = 'a'.repeat(30_000_000);
      const result = await writeEntriesToMemory(
        [
          {
            url: 'https://example.com/first',
            changefreq: 'invalid-first' as EnumChangefreq,
            img: [{ url: 'https://example.com/1.jpg', caption: bigCaption }],
          },
          {
            url: 'https://example.com/second',
            changefreq: 'invalid-second' as EnumChangefreq,
            img: [{ url: 'https://example.com/2.jpg', caption: bigCaption }],
          },
        ],
        {
          makeSitemap: () =>
            new SitemapStream({
              errorHandler: (err) => errors.push(err),
            }),
        }
      );

      assert.strictEqual(result.sitemaps.length, 2);
      const frequencyErrors = errors.filter(
        (err) => err instanceof ChangeFreqInvalidError
      );
      assert.strictEqual(frequencyErrors.length, 2);
      assert.match(frequencyErrors[0].message, /invalid-first/);
      assert.match(frequencyErrors[1].message, /invalid-second/);
    });

    it('increments sitemap index sequentially across mixed byte and count splits', async () => {
      const bigCaption = 'a'.repeat(30_000_000);
      const result = await writeEntriesToMemory(
        [
          {
            url: 'https://example.com/1',
            img: [{ url: 'https://example.com/1.jpg', caption: bigCaption }],
          },
          {
            url: 'https://example.com/2',
            img: [{ url: 'https://example.com/2.jpg', caption: bigCaption }],
          },
          'https://example.com/3',
          'https://example.com/4',
        ],
        { limit: 2 }
      );

      assert.strictEqual(result.sitemaps.length, 3);
      assert.deepStrictEqual(result.indices, [0, 1, 2]);
      assert.ok(result.sitemaps[0].toString('utf8').includes('/1'));
      assert.ok(result.sitemaps[1].toString('utf8').includes('/2'));
      assert.ok(result.sitemaps[1].toString('utf8').includes('/3'));
      assert.ok(result.sitemaps[2].toString('utf8').includes('/4'));
    });

    it('falls back to URL limit for custom SitemapStream subclasses and wrappers', async () => {
      class CustomSitemapStream extends SitemapStream {
        protected itemXML(item: SitemapItemLoose | string): string {
          return super.itemXML(item).replace('</url>', '<!--custom--></url>');
        }
      }

      const subclassResult = await writeEntriesToMemory(
        [
          'https://example.com/1',
          'https://example.com/2',
          'https://example.com/3',
        ],
        {
          limit: 2,
          makeSitemap: () => new CustomSitemapStream(),
        }
      );
      assert.strictEqual(subclassResult.sitemaps.length, 2);
      assert.deepStrictEqual(subclassResult.indices, [0, 1]);
      assert.ok(
        subclassResult.sitemaps[0].toString('utf8').includes('<!--custom-->')
      );

      const wrapperItems: unknown[][] = [];
      const sms = new SitemapAndIndexStream({
        limit: 2,
        getSitemapStream: (i: number): [string, SitemapStream, WriteStream] => {
          const collected: unknown[] = [];
          wrapperItems.push(collected);
          const wrapper = new PassThrough({ objectMode: true });
          const ws = new Writable({
            objectMode: true,
            write(chunk, _enc, cb): void {
              collected.push(chunk);
              cb();
            },
          }) as unknown as WriteStream;
          wrapper.pipe(ws);
          return [
            `https://example.com/sitemap-${i}.xml`,
            wrapper as unknown as SitemapStream,
            ws,
          ];
        },
      });
      await pipeline(
        Readable.from([
          'https://example.com/1',
          'https://example.com/2',
          'https://example.com/3',
        ]),
        sms,
        new Writable({
          write(_c, _e, cb): void {
            cb();
          },
        })
      );

      assert.deepStrictEqual(wrapperItems, [
        ['https://example.com/1', 'https://example.com/2'],
        ['https://example.com/3'],
      ]);
    });

    const bigEntry = (n: number): SitemapItemLoose => ({
      url: `https://example.com/${n}`,
      img: [
        { url: 'https://example.com/a.jpg', caption: 'a'.repeat(30_000_000) },
      ],
    });

    it('writes every entry when itemXML remembers what it has seen', async () => {
      const seen = new Set<unknown>();
      class UniqueSitemap extends SitemapStream {
        protected itemXML(item: SitemapItemLoose | string): string {
          const xml = super.itemXML(item);
          const isNew = !seen.has(item);
          seen.add(item);
          return isNew ? xml : '';
        }
      }
      const { sitemaps } = await writeEntriesToMemory(
        [bigEntry(1), bigEntry(2)],
        { makeSitemap: () => new UniqueSitemap({ level: ErrorLevel.SILENT }) }
      );
      const xml = Buffer.concat(sitemaps).toString();
      assert.ok(xml.includes('/1</loc>') && xml.includes('/2</loc>'));
    });

    for (const method of ['_write', '_transform'] as const) {
      it(`gives the original items to a subclass that overrides ${method}`, async () => {
        const received: unknown[] = [];
        class Recorder extends SitemapStream {}
        Recorder.prototype[method] = function (
          item: SitemapItemLoose,
          encoding: string,
          callback: () => void
        ): void {
          received.push(item);
          SitemapStream.prototype[method].call(
            this,
            item,
            encoding as BufferEncoding,
            callback
          );
        };
        const items = ['https://example.com/1', 'https://example.com/2'];
        await writeEntriesToMemory(items, {
          makeSitemap: () => new Recorder(),
        });
        assert.deepStrictEqual(received, items);
      });
    }

    it('gives the original items to a sitemap with a writev option', async () => {
      const received: unknown[] = [];
      const options: DuplexOptions = {
        writev: (chunks, callback) => {
          received.push(...chunks.map(({ chunk }) => chunk));
          callback();
        },
      };
      const items = ['https://example.com/1', 'https://example.com/2'];
      await writeEntriesToMemory(items, {
        makeSitemap: () => {
          const sitemap = new SitemapStream(options as SitemapStreamOptions);
          sitemap.cork();
          setImmediate(() => sitemap.uncork());
          return sitemap;
        },
      });
      assert.deepStrictEqual(received, items);
    });

    it('checks an entry with the options of the sitemap that it is written to', async () => {
      const entries = [
        bigEntry(1),
        { ...bigEntry(2), changefreq: 'nope' as EnumChangefreq },
      ];
      const levels = [ErrorLevel.SILENT, ErrorLevel.THROW];
      const write = (order: ErrorLevel[]): Promise<{ sitemaps: Buffer[] }> =>
        writeEntriesToMemory(entries, {
          makeSitemap: (i) =>
            new SitemapStream({
              level: order[i],
              errorHandler: (err, level) => {
                if (
                  level === ErrorLevel.THROW &&
                  err instanceof ChangeFreqInvalidError
                ) {
                  throw err;
                }
              },
            }),
        });
      await assert.rejects(write(levels), ChangeFreqInvalidError);
      assert.strictEqual((await write(levels.reverse())).sitemaps.length, 2);
    });

    it('emits an Error when errorHandler throws something else', async () => {
      await assert.rejects(
        writeEntriesToMemory(
          [
            {
              url: 'https://example.com/',
              changefreq: 'nope' as EnumChangefreq,
            },
          ],
          {
            makeSitemap: () =>
              new SitemapStream({
                errorHandler: () => {
                  // eslint-disable-next-line @typescript-eslint/only-throw-error -- callers can throw any value
                  throw 'plain string';
                },
              }),
          }
        ),
        new Error('plain string')
      );
    });

    it('lets errorHandler change the level of its sitemap', async () => {
      let reports = 0;
      await writeEntriesToMemory(
        [1, 2, 3].map((n) => ({
          url: `https://example.com/${n}`,
          changefreq: 'nope' as EnumChangefreq,
        })),
        {
          makeSitemap: () => {
            const sitemap: SitemapStream = new SitemapStream({
              errorHandler: () => {
                reports++;
                sitemap.level = ErrorLevel.SILENT;
              },
            });
            return sitemap;
          },
        }
      );
      assert.strictEqual(reports, 1);
    });

    it('writes the head first when the caller has corked its own entry', async () => {
      const { sitemaps } = await writeEntriesToMemory(
        ['https://example.com/a'],
        {
          makeSitemap: () => {
            const sitemap = new SitemapStream();
            sitemap.cork();
            sitemap.write('https://example.com/home');
            process.nextTick(() => sitemap.uncork());
            return sitemap;
          },
        }
      );
      assert.match(
        sitemaps[0].toString(),
        /^<\?xml.*<urlset.*home<\/loc>.*\/a<\/loc>.*<\/urlset>$/
      );
    });

    it('keeps the order when errorHandler writes to its own sitemap', async () => {
      const { sitemaps } = await writeEntriesToMemory(
        [
          {
            url: 'https://example.com/1',
            changefreq: 'nope' as EnumChangefreq,
          },
        ],
        {
          makeSitemap: () => {
            const sitemap: SitemapStream = new SitemapStream({
              errorHandler: () => sitemap.write('https://example.com/extra'),
            });
            return sitemap;
          },
        }
      );
      assert.match(
        sitemaps[0].toString(),
        /^<\?xml.*<urlset.*\/1<\/loc>.*\/extra<\/loc>/
      );
    });

    it('writes the header once when a subclass overrides headXML', async () => {
      class PushedHead extends SitemapStream {
        protected headXML(): string {
          this.push(super.headXML());
          return '';
        }
      }
      const { sitemaps } = await writeEntriesToMemory(
        ['https://example.com/1'],
        { makeSitemap: () => new PushedHead() }
      );
      assert.strictEqual(sitemaps[0].toString().split('<urlset').length, 2);
    });

    it('declares namespaces that the header of an earlier entry leaves out', async () => {
      const { sitemaps } = await writeEntriesToMemory(
        [{ url: 'https://example.com/1', img: 'https://example.com/1.jpg' }],
        {
          makeSitemap: () => {
            const sitemap = new SitemapStream({ xmlns: {} as NSArgs });
            sitemap.write('https://example.com/home');
            sitemap.xmlns = { image: true } as NSArgs;
            return sitemap;
          },
        }
      );
      assert.match(sitemaps[0].toString(), /<url xmlns:image="[^"]+"><loc>/);
    });

    for (const [change, expected] of [
      [{ hostname: 'https://new.example' }, '<loc>https://new.example/a</loc>'],
      [{ lastmodDateOnly: true }, '<lastmod>2024-01-02</lastmod>'],
    ] as const) {
      const option = Object.keys(change)[0];
      it(`uses a ${option} that changes while entries wait in the sitemap`, async () => {
        const sitemap = new SitemapStream({ hostname: 'https://old.example' });
        sitemap.cork();
        async function* entries(): AsyncGenerator<SitemapItemLoose> {
          yield { url: '/a', lastmod: '2024-01-02T03:04:05.000Z' };
          while (!sitemap.writableLength) await nextTurn();
          Object.assign(sitemap, change);
          sitemap.uncork();
        }
        const { sitemaps } = await writeEntriesToMemory(entries(), {
          makeSitemap: () => sitemap,
        });
        assert.ok(sitemaps[0].toString().includes(expected));
      });
    }

    it('fails when the logger throws on an oversized entry', async () => {
      const caption = 'x'.repeat(LIMITS.MAX_SITEMAP_BYTES);
      const img = [{ url: 'https://example.com/a.jpg', caption }];
      await assert.rejects(
        writeEntriesToMemory(
          ['https://example.com/', { url: 'https://example.com/huge', img }],
          {
            logger: () => {
              throw new Error('strict logger');
            },
          }
        ),
        /strict logger/
      );
    });

    it('splits a subclass that overrides _construct only at limit', async () => {
      class LateSitemap extends SitemapStream {
        _construct(callback: () => void): void {
          callback();
        }
      }
      const { sitemaps } = await writeEntriesToMemory(
        [bigEntry(1), bigEntry(2)],
        { makeSitemap: () => new LateSitemap() }
      );
      assert.strictEqual(sitemaps.length, 1);
    });

    it('uses options that a sitemap sets in _construct', async () => {
      class LateHostname extends SitemapStream {
        _construct(callback: () => void): void {
          setImmediate(() => {
            this.hostname = 'https://example.com';
            callback();
          });
        }
      }
      const { sitemaps } = await writeEntriesToMemory(['/a'], {
        makeSitemap: () =>
          new LateHostname({ hostname: 'https://old.example' }),
      });
      assert.match(sitemaps[0].toString(), /<loc>https:\/\/example.com\/a</);
    });

    it('closes the sitemap when its header is invalid', async () => {
      const sitemap = new SitemapStream();
      sitemap.xmlns = { custom: ['bad'] } as unknown as NSArgs;
      await assert.rejects(
        writeEntriesToMemory(['https://example.com/1'], {
          makeSitemap: () => sitemap,
        }),
        /Invalid namespace format/
      );
      assert.ok(sitemap.destroyed);
    });

    it('waits for async sitemaps and Writable targets on rollover and flush', async () => {
      const stored: string[] = [];
      const stream = new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: async (
          i
        ): Promise<[string, SitemapStream, Writable]> => {
          await nextTurn();
          assert.strictEqual(stored.length, i);
          const sitemap = new SitemapStream();
          let xml = '';
          const target = new Writable({
            write(chunk, encoding, callback) {
              xml += chunk.toString();
              callback();
            },
            final(callback) {
              setImmediate(() => {
                stored.push(xml);
                callback();
              });
            },
          });
          sitemap.pipe(target);
          return [`https://example.com/${i}.xml`, sitemap, target];
        },
      });
      const index = streamToPromise(stream);
      stream.write('https://example.com/a');
      stream.end('https://example.com/b');
      assert.deepStrictEqual(
        (await index).toString().match(/<loc>[^<]+<\/loc>/g),
        [
          '<loc>https://example.com/0.xml</loc>',
          '<loc>https://example.com/1.xml</loc>',
        ]
      );
      assert.strictEqual(stored.length, 2);
      assert.match(stored[0], /\/a<\/loc>.*<\/urlset>$/);
      assert.match(stored[1], /\/b<\/loc>.*<\/urlset>$/);
    });

    it('reports the sitemap index and cause when getSitemapStream rejects', async () => {
      const cause = new Error('upload unavailable');
      const stream = new SitemapAndIndexStream({
        limit: 1,
        getSitemapStream: async (
          i
        ): Promise<[string, SitemapStream, Writable]> => {
          if (i === 1) throw cause;
          const sitemap = new SitemapStream();
          return [
            'https://example.com/0.xml',
            sitemap,
            sitemap.pipe(new PassThrough()),
          ];
        },
      });
      const index = streamToPromise(stream);
      stream.write('https://example.com/a');
      stream.end('https://example.com/b');
      await assert.rejects(index, (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /index 1\b/);
        assert.strictEqual(err.cause, cause);
        return true;
      });
    });

    it('destroys both streams when getSitemapStream resolves after destruction', async () => {
      const sitemap = new SitemapStream();
      const target = new PassThrough();
      const stream = new SitemapAndIndexStream({
        getSitemapStream: async (): Promise<
          [string, SitemapStream, Writable]
        > => {
          await nextTurn();
          return ['https://example.com/0.xml', sitemap, target];
        },
      });
      stream.write('https://example.com/a');
      stream.destroy();
      await nextTurn();
      assert.ok(sitemap.destroyed);
      assert.ok(target.destroyed);
    });

    it('calls getSitemapStream and writes synchronously on the first write', () => {
      const sitemap = new SitemapStream();
      sitemap.cork();
      let calls = 0;
      const stream = new SitemapAndIndexStream({
        getSitemapStream: () => {
          calls++;
          return [
            'https://example.com/sitemap-0.xml',
            sitemap,
            new PassThrough(),
          ];
        },
      });
      stream.write('https://example.com/a');
      assert.strictEqual(calls, 1);
      assert.ok(sitemap.writableLength > 0);
      stream.destroy();
    });

    for (const items of [
      ['not a url', 'https://example.com/a'],
      ['https://example.com/a', 'not a url'],
    ]) {
      it(`emits an error on the sitemap for ${items.join(', ')}`, async () => {
        const sitemapErrors: string[] = [];
        await assert.rejects(
          writeEntriesToMemory(items, {
            makeSitemap: () =>
              new SitemapStream().on('error', (err) =>
                sitemapErrors.push(err.message)
              ),
          }),
          /Invalid URL/
        );
        assert.deepStrictEqual(sitemapErrors, ['Invalid URL']);
      });
    }

    it('handles different sitemap options across a byte-size rotation without double warnings', async () => {
      const errors: Error[] = [];
      const bigCaption = 'a'.repeat(30_000_000);
      const result = await writeEntriesToMemory(
        [
          {
            url: '/first',
            img: [{ url: '/1.jpg', caption: bigCaption }],
          },
          {
            url: '/second',
            changefreq: 'invalid-freq' as EnumChangefreq,
            img: [{ url: '/2.jpg', caption: bigCaption }],
          },
        ],
        {
          makeSitemap: (i) =>
            new SitemapStream({
              hostname:
                i === 0 ? 'https://one.example.com' : 'https://two.example.com',
              xmlns:
                i === 0
                  ? { news: false, xhtml: false, image: false, video: false }
                  : { news: true, xhtml: true, image: true, video: true },
              errorHandler: (err) => errors.push(err),
            }),
        }
      );

      assert.strictEqual(result.sitemaps.length, 2);
      assert.strictEqual(
        errors.filter((err) => err instanceof ChangeFreqInvalidError).length,
        1
      );

      assert.ok(
        result.sitemaps[0]
          .toString('utf8')
          .includes('https://one.example.com/first')
      );

      assert.ok(
        result.sitemaps[1]
          .toString('utf8')
          .includes('https://two.example.com/second')
      );

      assert.ok(
        !result.sitemaps[1].toString('utf8').includes('<url xmlns:image=')
      );
    });

    it('passes raw items when sitemap.write is wrapped and falls back to URL limit', async () => {
      const seenUrls: string[] = [];
      const result = await writeEntriesToMemory(
        [
          { url: 'https://example.com/1' },
          { url: 'https://example.com/2' },
          { url: 'https://example.com/3' },
        ],
        {
          limit: 2,
          makeSitemap: () => {
            const sm = new SitemapStream();
            const originalWrite = sm.write.bind(sm);
            sm.write = ((item: SitemapItemLoose, ...rest: unknown[]) => {
              seenUrls.push(typeof item === 'string' ? item : item.url);
              return (originalWrite as (...args: unknown[]) => boolean)(
                item,
                ...rest
              );
            }) as typeof sm.write;
            return sm;
          },
        }
      );

      assert.strictEqual(result.sitemaps.length, 2);
      assert.deepStrictEqual(seenUrls, [
        'https://example.com/1',
        'https://example.com/2',
        'https://example.com/3',
      ]);
    });

    it('places consecutive oversized entries in separate sitemaps with one warning each', async () => {
      const warnings: unknown[][] = [];
      const makeOversized = (n: number): SitemapItemLoose => ({
        url: `https://example.com/huge-${n}`,
        img: [
          {
            url: `https://example.com/huge-${n}.jpg`,
            caption: 'x'.repeat(LIMITS.MAX_SITEMAP_BYTES),
          },
        ],
      });
      const result = await writeEntriesToMemory(
        [makeOversized(1), makeOversized(2)],
        {
          level: ErrorLevel.WARN,
          logger: (_lvl, ...msg) => warnings.push(msg),
        }
      );

      assert.strictEqual(result.sitemaps.length, 2);
      assert.deepStrictEqual(result.indices, [0, 1]);
      assert.strictEqual(warnings.length, 2);
      assert.ok(result.sitemaps[0].toString('utf8').includes('/huge-1'));
      assert.ok(!result.sitemaps[0].toString('utf8').includes('/huge-2'));
      assert.ok(result.sitemaps[1].toString('utf8').includes('/huge-2'));
    });

    it(
      'does not start another sitemap after being destroyed mid-byte-rotation',
      { timeout: 2000 },
      async () => {
        let releaseFirstTarget = (): void => undefined;
        const requested: number[] = [];
        const bigCaption = 'a'.repeat(30_000_000);
        const sms = new SitemapAndIndexStream({
          getSitemapStream: (
            i: number
          ): [string, SitemapStream, WriteStream] => {
            requested.push(i);
            const sm = new SitemapStream();
            const ws = new Writable({
              write(_chunk, _encoding, callback): void {
                callback();
              },
              final(callback): void {
                if (i === 0) {
                  releaseFirstTarget = () => callback();
                } else {
                  callback();
                }
              },
            }) as unknown as WriteStream;
            sm.pipe(ws);
            return [`https://example.com/sitemap-${i}.xml`, sm, ws];
          },
        });
        sms.on('error', () => undefined);
        sms.resume();
        sms.write({
          url: 'https://example.com/1',
          img: [{ url: 'https://example.com/1.jpg', caption: bigCaption }],
        });

        sms.write({
          url: 'https://example.com/2',
          img: [{ url: 'https://example.com/2.jpg', caption: bigCaption }],
        });

        await new Promise((resolve) => setImmediate(resolve));
        sms.destroy();
        releaseFirstTarget();
        await new Promise((resolve) => setImmediate(resolve));

        assert.deepStrictEqual(requested, [0]);
      }
    );
  });
});

function writeData(
  sms: SitemapStream | SitemapAndIndexStream,
  data: string
): Promise<void> {
  if (!sms.write(data)) {
    return new Promise((resolve) => {
      sms.once('drain', resolve);
    });
  }
  return Promise.resolve();
}
