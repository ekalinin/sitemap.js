import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createReadStream, mkdtempSync, readFileSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { Readable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { Gzip, gunzipSync } from 'node:zlib';
import {
  EnumChangefreq,
  ErrorLevel,
  InvalidLimitError,
  InvalidURLError,
  lineSeparatedURLsToSitemapOptions,
  renderSitemap,
  simpleSitemapAndIndex,
  SitemapStream,
  streamToPromise,
  writeSitemap,
  type SitemapItemLoose,
} from '../dist/index.js';

const hostname = 'https://example.com';
const mocks = join(import.meta.dirname, 'mocks');
const richEntries: SitemapItemLoose[] = JSON.parse(
  readFileSync(join(mocks, 'sampleconfig.json'), 'utf8')
).urls;

function* paths(count: number, failAt?: number): Generator<string> {
  for (let i = 1; i <= count; i++) {
    if (i === failAt) throw new Error('db lost');
    yield `/p/${i}`;
  }
}
const countTags = (xml: string, tag: string): number =>
  xml.split(`<${tag}>`).length - 1;
const viaStream = async (
  entries: Iterable<unknown>,
  options = {}
): Promise<string> =>
  String(
    await streamToPromise(
      Readable.from(entries).pipe(
        new SitemapStream({ hostname, logger: false, ...options })
      )
    )
  );

const newsEntries = (count: number): SitemapItemLoose[] =>
  Array.from({ length: count }, (_, i) => ({
    url: `/n/${i}`,
    news: {
      title: 'Merger talks',
      publication: { name: 'The Example Times', language: 'en' },
      publication_date: '2026-12-25',
    },
  }));

describe('renderSitemap', () => {
  it('renders the same XML as SitemapStream', async () => {
    const optionSets = [
      {},
      { lastmodDateOnly: true, xslUrl: 'https://example.com/a.xsl' },
      { xmlns: { news: false, video: false, xhtml: false, image: false } },
    ];
    for (const options of optionSets) {
      assert.strictEqual(
        await renderSitemap({
          hostname,
          entries: richEntries,
          logger: false,
          ...options,
        }),
        await viaStream(richEntries, options)
      );
    }
  });

  it('accepts every documented kind of entries', async () => {
    const expected = await viaStream(['/p/1', '/p/2']);
    async function* cursor(): AsyncGenerator<string> {
      yield* paths(2);
    }
    const kinds = [
      ['/p/1', '/p/2'],
      new Set(['/p/1', '/p/2']),
      paths(2),
      cursor(),
      cursor,
      async () => ['/p/1', '/p/2'],
      Readable.from(paths(2)),
      ReadableStream.from(paths(2)),
    ];
    for (const entries of kinds) {
      assert.strictEqual(await renderSitemap({ hostname, entries }), expected);
    }
  });

  it('rejects an entry without a URL, at every level', async () => {
    const urls = join(mocks, 'cli-urls.txt');
    const kinds: [string, Iterable<unknown> | AsyncIterable<unknown>][] = [
      ['an object without url', [{ loc: '/a' }]],
      ['a null url', [{ url: null }]],
      ['undefined', [undefined]],
      ['file bytes', createReadStream(urls)],
      ['file text', createReadStream(urls, 'utf8')],
    ];
    for (const [name, entries] of kinds) {
      await assert.rejects(
        renderSitemap({
          hostname,
          entries: entries as Iterable<string>,
          level: ErrorLevel.SILENT,
        }),
        TypeError,
        name
      );
    }
    // URL parsing drops line breaks at the ends, so these stay valid
    assert.strictEqual(
      await renderSitemap({ hostname, entries: ['/p/1\n'] }),
      await viaStream(['/p/1'])
    );
  });

  it('iterates a query that is also a promise for every row', async () => {
    const query = {
      async *[Symbol.asyncIterator]() {
        yield '/p/1';
      },
      then() {
        throw new Error('loaded every row');
      },
    };
    assert.strictEqual(
      await renderSitemap({ hostname, entries: () => query }),
      await viaStream(['/p/1'])
    );
  });

  it('awaits promises in an array, as for await does', async () => {
    const entries = [Promise.resolve('/p/1')] as unknown as string[];
    assert.strictEqual(
      await renderSitemap({ hostname, entries }),
      await viaStream(['/p/1'])
    );
  });

  it('renders an empty urlset for no entries', async () => {
    assert.strictEqual(
      await renderSitemap({ hostname, entries: [] }),
      await viaStream([])
    );
  });

  it('holds 50,000 entries and rejects more', async () => {
    const xml = await renderSitemap({ hostname, entries: paths(50_000) });
    assert.strictEqual(countTags(xml, 'url'), 50_000);
    await assert.rejects(
      renderSitemap({ hostname, entries: paths(50_001) }),
      RangeError
    );
  });

  it('rejects a file path, which is an iterable of characters', async () => {
    await assert.rejects(
      // @ts-expect-error a string is not a list of entries
      renderSitemap({ hostname, entries: 'urls.txt' }),
      TypeError
    );

    await assert.rejects(
      // @ts-expect-error null is not a list of entries
      renderSitemap({ hostname, entries: null }),
      TypeError
    );
  });

  it('renders an entry that is over 50 MB by itself', async () => {
    const xml = await renderSitemap({
      hostname,
      level: ErrorLevel.SILENT,
      entries: [
        {
          url: '/a',
          img: { url: '/i.png', caption: 'x'.repeat(51 * 2 ** 20) },
        },
      ],
    });
    assert.strictEqual(countTags(xml, 'url'), 1);
  });

  it('reports invalid entries according to level', async () => {
    const entries = [{ url: '/', changefreq: 'often' as EnumChangefreq }];
    const logged: unknown[][] = [];
    await renderSitemap({
      hostname,
      entries,
      logger: (...args) => logged.push(args),
    });
    assert.strictEqual(logged.length, 1);
    await assert.rejects(
      renderSitemap({ hostname, entries, level: ErrorLevel.THROW }),
      { name: 'ChangeFreqInvalidError' }
    );
  });

  it('warns once about more than 1,000 news entries, even at THROW', async () => {
    const warnings = async (entries: SitemapItemLoose[]): Promise<string[]> => {
      const logged: string[] = [];
      const xml = await renderSitemap({
        hostname,
        entries,
        level: ErrorLevel.THROW,
        logger: (level, ...message) =>
          logged.push(`${level}: ${message.join(' ')}`),
      });
      assert.strictEqual(xml, await viaStream(entries));
      return logged;
    };
    const withoutNews = [...paths(1001)].map((url) => ({ url }));
    assert.deepStrictEqual(
      await warnings([...withoutNews, ...newsEntries(1000)]),
      []
    );
    const logged = await warnings(newsEntries(1001));
    assert.strictEqual(logged.length, 1);
    assert.match(logged[0], /^warn: .*\b1001 news entries.*\b1000\b/);
  });

  it('logs nothing about news entries when silenced', async () => {
    const { mock: consoleWarn } = mock.method(console, 'warn', () => undefined);
    try {
      const entries = newsEntries(1001);
      await renderSitemap({ hostname, entries, logger: false });
      await renderSitemap({ hostname, entries, level: ErrorLevel.SILENT });
      assert.strictEqual(consoleWarn.callCount(), 0);
      await renderSitemap({ hostname, entries });
      assert.strictEqual(consoleWarn.callCount(), 1);
    } finally {
      consoleWarn.restore();
    }
  });

  it('closes the source when an entry is invalid, even the first', async () => {
    for (const before of [0, 3]) {
      let closed = false;
      const source = function* (): Generator<string> {
        try {
          yield* paths(before);
          yield 'http://[';
          yield '/never';
        } finally {
          closed = true;
        }
      };
      await assert.rejects(renderSitemap({ hostname, entries: source() }));
      assert.ok(closed, `after ${before} valid entries`);
    }
  });
});

describe('writeSitemap', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sitemap-write-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const read = (name: string): Promise<string> =>
    readFile(join(dir, name), 'utf8');

  it('writes one sitemap.xml up to the limit, and an index past it', async () => {
    const one = await writeSitemap({
      hostname,
      entries: paths(3),
      dir: join(dir, 'one'),
      limit: 3,
    });
    assert.deepStrictEqual(one, {
      url: 'https://example.com/sitemap.xml',
      files: [join(dir, 'one', 'sitemap.xml')],
      count: 3,
    });

    assert.strictEqual(
      await read('one/sitemap.xml'),
      await viaStream(paths(3))
    );

    const split = await writeSitemap({
      hostname,
      entries: paths(4),
      dir: join(dir, 'split'),
      limit: 3,
    });
    assert.strictEqual(split.url, 'https://example.com/sitemap.xml');
    assert.strictEqual(split.count, 4);
    assert.strictEqual(split.files[0], join(dir, 'split', 'sitemap.xml'));
    assert.deepStrictEqual(
      (await readdir(join(dir, 'split'))).sort(),
      ['sitemap-0.xml', 'sitemap-1.xml', 'sitemap.xml'].sort()
    );
    assert.strictEqual(split.files.length, 3, 'every file written is reported');
    assert.strictEqual(
      await read('split/sitemap-1.xml'),
      await viaStream(['/p/4'])
    );
  });

  it('starts no empty sitemap when the last one is exactly full', async () => {
    await writeSitemap({ hostname, entries: paths(6), dir, limit: 3 });
    assert.strictEqual(countTags(await read('sitemap.xml'), 'sitemap'), 2);
  });

  it('writes an empty urlset for no entries', async () => {
    const { count } = await writeSitemap({ hostname, entries: [], dir });
    assert.strictEqual(count, 0);
    assert.strictEqual(await read('sitemap.xml'), await viaStream([]));
  });

  it('writes the same XML as simpleSitemapAndIndex', async () => {
    const old = await mkdtemp('sitemap-test-');
    try {
      for (const gzip of [true, false]) {
        const ext = gzip ? '.xml.gz' : '.xml';
        const xslUrl = 'https://example.com/a.xsl';
        const publicBasePath = '/maps/';
        await simpleSitemapAndIndex({
          hostname,
          sourceData: richEntries,
          destinationDir: relative('.', old),
          limit: 4,
          logger: false,
          gzip,
          xslUrl,
          publicBasePath,
        });
        const { url, files } = await writeSitemap({
          hostname,
          entries: richEntries,
          dir,
          limit: 4,
          logger: false,
          gzip,
          xslUrl,
          publicBasePath,
        });
        assert.strictEqual(url, `https://example.com/maps/sitemap${ext}`);
        const oldNames = (await readdir(old)).filter((n) => n.endsWith(ext));
        assert.ok(oldNames.length > 2, 'the sample splits');
        assert.strictEqual(files.length, oldNames.length);
        const load = async (path: string): Promise<string> => {
          const data = await readFile(path);
          return String(gzip ? gunzipSync(data) : data);
        };
        for (const name of oldNames) {
          const newName = name.replace('sitemap-index', 'sitemap');
          assert.strictEqual(
            await load(join(dir, newName)),
            await load(join(old, name)),
            name
          );
        }
      }
    } finally {
      await rm(old, { recursive: true, force: true });
    }
  });

  it('splits before a file passes 50 MB, counted in bytes', async () => {
    const img = Array.from({ length: 1000 }, (_, i) => ({
      url: `/${i}.jpg`,
      caption: 'é'.repeat(500),
    }));
    function* big(): Generator<SitemapItemLoose> {
      for (let i = 0; i < 60; i++) yield { url: `/p/${i}`, img };
    }
    const { files, count } = await writeSitemap({
      hostname,
      entries: big(),
      dir,
    });
    assert.strictEqual(count, 60);
    let urls = 0;
    const sizes: number[] = [];
    for (const file of files.slice(1)) {
      const data = await readFile(file);
      sizes.push(data.length);
      urls += countTags(data.toString(), 'url');
    }
    assert.strictEqual(urls, 60);
    assert.strictEqual(sizes.length, 2);
    assert.ok(Math.max(...sizes) <= 50 * 1024 * 1024, `sizes: ${sizes}`);
    assert.ok(Math.max(...sizes) > 48 * 1024 * 1024, `sizes: ${sizes}`);
  });

  it('reports an index over 50 MB according to level and logger', async (t) => {
    const consoleWarn = t.mock.method(console, 'warn', () => undefined);
    const options = {
      hostname,
      publicBasePath: '&'.repeat(2_000),
      entries: () => paths(5_300),
      limit: 1,
      dir,
    };
    await assert.rejects(
      writeSitemap({ ...options, level: ErrorLevel.THROW }),
      /52428800 bytes/
    );
    assert.deepStrictEqual(await readdir(dir), []);
    await writeSitemap({ ...options, logger: false });
    assert.strictEqual(consoleWarn.mock.callCount(), 0);
  });

  it('leaves existing files unchanged when the source fails', async () => {
    const snapshot = async (): Promise<string[]> =>
      Promise.all(
        (await readdir(dir)).sort().map(async (n) => n + (await read(n)))
      );
    await writeSitemap({ hostname, entries: paths(10), dir, limit: 3 });
    const before = await snapshot();
    for (const failAt of [1, 8]) {
      await assert.rejects(
        writeSitemap({ hostname, entries: paths(10, failAt), dir, limit: 3 }),
        { message: 'db lost' }
      );
      assert.deepStrictEqual(await snapshot(), before);
    }
  });

  it('leaves an existing index unchanged if a sitemap cannot be moved', async () => {
    await writeFile(join(dir, 'sitemap.xml'), 'old');
    await mkdir(join(dir, 'sitemap-1.xml', 'blocker'), { recursive: true });
    await assert.rejects(
      writeSitemap({ hostname, entries: paths(4), dir, limit: 2 })
    );
    assert.strictEqual(await read('sitemap.xml'), 'old');
  });

  it('stops on abort, even if the source never answers', async () => {
    for (const before of [0, 5]) {
      const controller = new AbortController();
      let reading = (): void => undefined;
      const stuck = new Promise<void>((resolve) => {
        reading = resolve;
      });
      async function* source(): AsyncGenerator<string> {
        yield* paths(before);
        reading();
        await new Promise(() => undefined);
      }
      const written = writeSitemap({
        hostname,
        entries: source(),
        dir,
        limit: 2,
        signal: controller.signal,
      });
      await stuck;
      controller.abort();
      await assert.rejects(written, { name: 'AbortError' });
      assert.deepStrictEqual(await readdir(dir), []);
    }
  });

  it('destroys a stalled source stream on abort', async () => {
    const controller = new AbortController();
    const source = new Readable({ objectMode: true, read: () => undefined });
    source.push('/p/1');
    const written = writeSitemap({
      hostname,
      entries: source,
      dir,
      signal: controller.signal,
    });
    while (source.readableLength > 0) await setImmediate();
    controller.abort();
    await assert.rejects(written, { name: 'AbortError' });
    assert.ok(source.destroyed);
  });

  it('stops on an abort while it creates the folder', async () => {
    const controller = new AbortController();
    const written = writeSitemap({
      hostname,
      entries: () => new Promise<string[]>(() => undefined),
      dir,
      signal: controller.signal,
    });
    controller.abort();
    await assert.rejects(written, { name: 'AbortError' });
    assert.deepStrictEqual(await readdir(dir), []);
  });

  it('closes a source that arrives after an abort', async () => {
    const controller = new AbortController();
    const source = Readable.from(paths(1_000_000));
    let arrive = (): void => undefined;
    const written = writeSitemap({
      hostname,
      entries: () =>
        new Promise<Readable>((resolve) => {
          arrive = () => resolve(source);
        }),
      dir,
      signal: controller.signal,
    });
    controller.abort();
    await assert.rejects(written, { name: 'AbortError' });
    const closed = new Promise((resolve) => source.once('close', resolve));
    arrive();
    await closed;
  });

  it(
    'releases a generator that arrives after an abort',
    { timeout: 5000 },
    async () => {
      const controller = new AbortController();
      let arrive = (): void => undefined;
      let release = (): void => undefined;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      async function* rows(): AsyncGenerator<string> {
        try {
          yield* paths(1_000_000);
        } finally {
          release();
        }
      }
      const written = writeSitemap({
        hostname,
        entries: () =>
          new Promise<AsyncGenerator<string>>((resolve) => {
            arrive = () => resolve(rows());
          }),
        dir,
        signal: controller.signal,
      });
      controller.abort();
      await assert.rejects(written, { name: 'AbortError' });
      arrive();
      await released;
    }
  );

  it('rejects when the source stream fails at once', async () => {
    const missing = createReadStream(join(dir, 'missing.txt'));
    await assert.rejects(
      writeSitemap({
        hostname,
        entries: lineSeparatedURLsToSitemapOptions(missing),
        dir,
      }),
      { code: 'ENOENT' }
    );
  });

  it('rejects invalid options before reading any entry', async () => {
    let read = false;
    const entries = (): string[] => {
      read = true;
      return [];
    };
    const base = { hostname, entries, dir };
    await assert.rejects(
      writeSitemap({ ...base, hostname: 'example.com' }),
      InvalidURLError
    );

    await assert.rejects(
      writeSitemap({ ...base, limit: 50_001 }),
      InvalidLimitError
    );

    await assert.rejects(writeSitemap({ ...base, publicBasePath: '../x' }), {
      name: 'InvalidPublicBasePathError',
    });

    await assert.rejects(
      writeSitemap({ ...base, sitemapHostname: 'javascript:alert(1)' }),
      InvalidURLError
    );
    assert.strictEqual(read, false);
  });

  it('uses sitemapHostname for the index URLs and the result url', async () => {
    const sitemapHostname = 'https://cdn.example.com';
    const locs = (xml: string): string[] =>
      [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);

    const one = await writeSitemap({
      hostname,
      sitemapHostname,
      entries: paths(3),
      dir: join(dir, 'one'),
      limit: 3,
    });
    assert.strictEqual(one.url, 'https://cdn.example.com/sitemap.xml');
    assert.deepStrictEqual(locs(await read('one/sitemap.xml')), [
      'https://example.com/p/1',
      'https://example.com/p/2',
      'https://example.com/p/3',
    ]);

    const split = await writeSitemap({
      hostname,
      sitemapHostname,
      entries: paths(4),
      dir: join(dir, 'split'),
      limit: 3,
    });
    assert.strictEqual(split.url, 'https://cdn.example.com/sitemap.xml');
    assert.deepStrictEqual(locs(await read('split/sitemap.xml')), [
      'https://cdn.example.com/sitemap-0.xml',
      'https://cdn.example.com/sitemap-1.xml',
    ]);

    assert.deepStrictEqual(locs(await read('split/sitemap-0.xml')), [
      'https://example.com/p/1',
      'https://example.com/p/2',
      'https://example.com/p/3',
    ]);

    assert.deepStrictEqual(locs(await read('split/sitemap-1.xml')), [
      'https://example.com/p/4',
    ]);

    const withPath = await writeSitemap({
      hostname,
      sitemapHostname,
      publicBasePath: '/maps/',
      entries: paths(4),
      dir: join(dir, 'maps'),
      limit: 3,
    });
    assert.strictEqual(
      withPath.url,
      'https://cdn.example.com/maps/sitemap.xml'
    );

    assert.deepStrictEqual(locs(await read('maps/sitemap.xml')), [
      'https://cdn.example.com/maps/sitemap-0.xml',
      'https://cdn.example.com/maps/sitemap-1.xml',
    ]);

    assert.deepStrictEqual(locs(await read('maps/sitemap-0.xml')), [
      'https://example.com/p/1',
      'https://example.com/p/2',
      'https://example.com/p/3',
    ]);
  });

  it('rejects an invalid sitemapHostname before writing any file', async () => {
    const missing = join(dir, 'missing');
    let readEntries = false;
    await assert.rejects(
      writeSitemap({
        hostname,
        sitemapHostname: 'javascript:alert(1)',
        entries: (): string[] => {
          readEntries = true;
          return [];
        },
        dir: missing,
      }),
      InvalidURLError
    );
    assert.strictEqual(readEntries, false);
    await assert.rejects(readdir(missing), { code: 'ENOENT' });
    assert.deepStrictEqual(await readdir(dir), []);
  });

  it('writes the same output when sitemapHostname is omitted', async () => {
    const options = { hostname, entries: () => paths(4), limit: 3 };
    const omitted = await writeSitemap({
      ...options,
      dir: join(dir, 'omitted'),
    });
    const explicit = await writeSitemap({
      ...options,
      sitemapHostname: hostname,
      dir: join(dir, 'explicit'),
    });
    assert.deepStrictEqual(omitted.url, 'https://example.com/sitemap.xml');
    assert.strictEqual(explicit.url, omitted.url);
    for (const name of ['sitemap.xml', 'sitemap-0.xml', 'sitemap-1.xml']) {
      assert.strictEqual(
        await read(`omitted/${name}`),
        await read(`explicit/${name}`)
      );
    }
  });

  it('explains how to read a file when entries is a string', async () => {
    const entries = 'urls.txt' as unknown as string[];
    await assert.rejects(renderSitemap({ hostname, entries }), {
      name: 'TypeError',
      message: /^entries must be .*, got string\. .*readLines\(\)$/,
    });
  });

  it('names each file that has more than 1,000 news entries', async () => {
    const warnedAbout = async (
      count: number,
      options: { limit?: number; gzip?: boolean }
    ): Promise<(string | undefined)[]> => {
      const logged: string[] = [];
      await writeSitemap({
        hostname,
        entries: newsEntries(count),
        dir,
        level: ErrorLevel.THROW,
        logger: (_level, ...message) => logged.push(message.join(' ')),
        ...options,
      });
      return logged.map((line) => /[^/ ]+\.xml(\.gz)?/.exec(line)?.[0]);
    };
    assert.deepStrictEqual(await warnedAbout(2500, { limit: 1000 }), []);
    assert.deepStrictEqual(await warnedAbout(2500, { limit: 1200 }), [
      'sitemap-0.xml',
      'sitemap-1.xml',
    ]);
    assert.deepStrictEqual(await warnedAbout(1000, {}), []);
    assert.deepStrictEqual(await warnedAbout(1001, {}), ['sitemap.xml']);
    assert.deepStrictEqual(await warnedAbout(1001, { gzip: true }), [
      'sitemap.xml.gz',
    ]);
  });

  it('gzips in chunks of about 64 KB', async () => {
    const spy = mock.method(Gzip.prototype, 'write');
    try {
      await writeSitemap({ hostname, entries: paths(20000), dir, gzip: true });
      const sizes = spy.mock.calls.map((c) => c.arguments[0].length);
      const small = sizes.filter((size) => size < 64 * 1024);
      assert.ok(sizes.length > 10, `${sizes.length} chunks`);
      assert.ok(small.length <= 1, `${small.length} small chunks`);
    } finally {
      spy.mock.restore();
    }
  });

  it('reads URLs from a file, as the docs show', async () => {
    const list = join(mocks, 'cli-urls.txt');
    const file = await open(list);
    const a = await renderSitemap({ hostname, entries: file.readLines() });
    const b = await renderSitemap({
      hostname,
      entries: lineSeparatedURLsToSitemapOptions(createReadStream(list)),
    });
    assert.ok(countTags(a, 'url') > 0);
    assert.strictEqual(a, b);

    const again = await open(list);
    await writeSitemap({ hostname, entries: again.readLines(), dir });
    assert.strictEqual(await read('sitemap.xml'), a);
  });
});
