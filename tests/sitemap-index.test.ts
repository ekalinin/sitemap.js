import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  InvalidLimitError,
  InvalidURLError,
  LIMITS,
  SitemapStream,
} from '../dist/index.js';
import { devNull, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  existsSync,
  mkdtempSync,
  rmSync,
  createWriteStream,
  createReadStream,
} from 'node:fs';
import {
  SitemapIndexStream,
  SitemapAndIndexStream,
} from '../dist/lib/sitemap-index-stream.js';
import { streamToPromise } from '../dist/lib/sitemap-stream.js';
import {
  finished as finishedCallback,
  Readable,
  type TransformCallback,
  Writable,
} from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { readFileSync, WriteStream } from 'node:fs';
import { promisify } from 'node:util';
import { ErrorLevel, type IndexItem, type Logger } from '../dist/lib/types.js';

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
          bytes - Buffer.byteLength('<sitemap><loc></loc></sitemap>') - 1,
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

    it('should emit error if getSitemapStream returns invalid WriteStream', async () => {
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
          'WriteStream or undefined as the third element'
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
