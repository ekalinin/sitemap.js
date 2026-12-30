import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { writeSitemap, type Target } from 'sitemap/files';
import {
  readSet,
  renderSitemap,
  type Entries,
  type Issue,
  type SitemapEntry,
} from 'sitemap/xml';
import { writeSitemap as v10 } from '../../dist/index.js';
import {
  bucket,
  folder,
  hostname,
  locs,
  paths,
  signalled,
  temporaryFolder,
} from './helpers.ts';

const isAbort = { name: 'AbortError' };
const never = (): Promise<never> => new Promise(() => undefined);

describe('writeSitemap', () => {
  it('writes one sitemap.xml up to the limit, and an index past it', async (t) => {
    const dir = temporaryFolder(t);
    const one = await writeSitemap({
      hostname,
      entries: paths(3),
      dir,
      limit: 3,
    });
    assert.deepStrictEqual(one, {
      url: 'https://example.com/sitemap.xml',
      robotsTxt: 'Sitemap: https://example.com/sitemap.xml',
      needs: 'nothing',
      files: [join(dir, 'sitemap.xml')],
      count: 3,
    });
    const files = await folder(dir);
    assert.deepStrictEqual([...files.keys()], ['sitemap.xml']);
    assert.strictEqual(
      String(files.get('sitemap.xml')),
      await renderSitemap({ hostname, entries: paths(3) })
    );

    const split = await writeSitemap({
      hostname,
      entries: paths(7),
      dir,
      limit: 3,
    });
    const names = [
      'sitemap-0.xml',
      'sitemap-1.xml',
      'sitemap-2.xml',
      'sitemap.xml',
    ];
    assert.deepStrictEqual(
      split.files,
      names.map((name) => join(dir, name))
    );
    assert.strictEqual(split.count, 7);
    const now = await folder(dir);
    assert.deepStrictEqual([...now.keys()], names);
    assert.strictEqual(
      String(now.get('sitemap-2.xml')),
      await renderSitemap({ hostname, entries: ['/p/7'] })
    );

    assert.deepStrictEqual(
      locs(String(now.get('sitemap.xml'))),
      names.slice(0, 3).map((name) => `${hostname}/${name}`)
    );
  });

  it('makes the files and addresses that v10 makes, without unused namespaces', async (t) => {
    for (const gzip of [false, true]) {
      for (const count of [2, 5]) {
        const dir = temporaryFolder(t);
        const old = temporaryFolder(t);
        const shared = { hostname, limit: 2, gzip };
        const was = await v10({ ...shared, entries: paths(count), dir: old });
        const is = await writeSitemap({
          ...shared,
          entries: paths(count),
          dir,
        });
        assert.strictEqual(is.url, was.url);
        const [a, b] = [await folder(dir), await folder(old)];
        assert.deepStrictEqual([...a.keys()], [...b.keys()]);
        const text = (data?: Buffer): string =>
          String(gzip ? gunzipSync(data!) : data);
        for (const name of a.keys()) {
          const without = text(b.get(name)).replace(/ xmlns:\w+="[^"]*"/g, '');
          assert.strictEqual(text(a.get(name)), without, name);
        }
      }
    }
  });

  it('counts the namespaces of late pages as part of maxBytes', async () => {
    const { files, write } = bucket();
    const maxBytes = 40_000;
    const { count } = await writeSitemap({
      hostname,
      entries: Array.from({ length: 3000 }, (_, i) => ({
        url: `/${i}`,
        ...(i % 500 > 400 && { img: '/i.png' }),
      })),
      write,
      maxBytes,
    });
    assert.strictEqual(count, 3000);
    const sitemaps = [...files].filter(([name]) => name !== 'sitemap.xml');
    assert.ok(sitemaps.some(([, xml]) => /<url xmlns:/.test(String(xml))));
    for (const [name, xml] of sitemaps) {
      assert.ok(xml.byteLength <= maxBytes, `${name} has ${xml.byteLength}`);
    }
  });

  it('starts no empty sitemap when the last one is exactly full', async () => {
    const { files, write } = bucket();
    await writeSitemap({ hostname, entries: paths(6), write, limit: 3 });
    assert.strictEqual(files.size, 3);
  });

  it('accepts a list without pages', async () => {
    const { text, write } = bucket();
    const { count, files } = await writeSitemap({
      hostname,
      entries: [],
      write,
    });
    assert.deepStrictEqual([count, files], [0, ['sitemap.xml']]);
    assert.strictEqual(
      text('sitemap.xml'),
      await renderSitemap({ hostname, entries: [] })
    );
  });

  it('takes a function, and a query that is also a promise for every row', async () => {
    const { text, write } = bucket();
    const query = {
      async *[Symbol.asyncIterator]() {
        yield* paths(2);
      },
      then: () => assert.fail('read every row at once'),
    };
    for (const entries of [
      () => paths(2),
      async () => paths(2),
      () => query as unknown as Entries,
      [Promise.resolve('/p/1'), '/p/2'] as unknown as Entries,
      new ReadableStream<SitemapEntry>({
        start(controller) {
          for (const path of paths(2)) controller.enqueue(path);
          controller.close();
        },
      }) as unknown as Entries,
    ]) {
      await writeSitemap({ hostname, entries, write });
      assert.deepStrictEqual(locs(text('sitemap.xml')), [
        `${hostname}/p/1`,
        `${hostname}/p/2`,
      ]);
    }
  });

  it('puts the newest date of each sitemap in the index', async () => {
    const { text, write } = bucket();
    const dates = [
      '2026-12-03T01:00:00+02:00',
      '2026-12-02T23:30:00Z',
      '2026-12-01',
      undefined,
      'never',
      undefined,
      '2026-01-01',
    ];
    await writeSitemap({
      hostname,
      entries: dates.map((lastmod, i) => ({
        url: `/${i}`,
        ...(lastmod && { lastmod }),
      })),
      limit: 3,
      write,
      onIssue: () => undefined,
    });

    assert.deepStrictEqual(
      [...text('sitemap.xml').matchAll(/<sitemap>.*?<\/sitemap>/g)].map(
        ([one]) => /<lastmod>(.*?)</.exec(one)?.[1]
      ),
      ['2026-12-02T23:30:00Z', undefined, '2026-01-01']
    );
  });

  describe('splitting by bytes', () => {
    it('starts a new sitemap before one is too large', async () => {
      const { files, text, write } = bucket();
      const entries = Array.from(
        { length: 100 },
        (_, i) => `/${'x'.repeat(200)}${i}`
      );
      const maxBytes = 10_000;
      const { count } = await writeSitemap({
        hostname,
        entries,
        maxBytes,
        write,
      });
      assert.strictEqual(count, 100);
      const names = [...files.keys()].slice(0, -1);
      assert.ok(names.length > 2);
      assert.deepStrictEqual(
        names.flatMap((name) => locs(text(name))),
        entries.map((path) => hostname + path)
      );
      const sizes = names.map((name) => files.get(name)!.length);
      assert.ok(Math.max(...sizes) <= maxBytes, String(sizes));
      const one = sizes[0] - files.get(names.at(-1)!)!.length;
      assert.ok(one >= 0);
      // Another page of about 250 bytes would not fit
      assert.ok(sizes.slice(0, -1).every((size) => size > maxBytes - 300));
    });

    it('counts bytes and not characters, up to the last one', async () => {
      const page = (title: string): SitemapEntry => ({
        url: '/a',
        news: {
          publication: { name: 'N', language: 'ja' },
          publication_date: new Date(),
          title,
        },
      });
      const entries = [page('日本'), page('日本')];
      const size = Buffer.byteLength(
        await renderSitemap({ hostname, entries })
      );
      for (const [maxBytes, count] of [
        [size, 1],
        [size - 1, 3],
      ]) {
        const { files, write } = bucket();
        await writeSitemap({ hostname, entries, maxBytes, write });
        assert.strictEqual(files.size, count, String(maxBytes));
      }
    });

    it('fails for a page that is too large alone, and names it', async () => {
      const { files, write } = bucket();
      await assert.rejects(
        writeSitemap({
          hostname,
          entries: ['/a', `/${'b'.repeat(900)}`],
          maxBytes: 1000,
          write,
        }),
        { name: 'RangeError', message: /^\/bbb.* 1000 bytes/ }
      );
      assert.ok(!files.has('sitemap.xml'));
    });
  });

  describe('with `write`', () => {
    it('gives the names and bytes that `dir` gives', async (t) => {
      for (const gzip of [false, true]) {
        for (const limit of [2, 10]) {
          const dir = temporaryFolder(t);
          const { files, types, write } = bucket();
          const shared = { hostname, limit, gzip };
          const a = await writeSitemap({ ...shared, entries: paths(5), dir });
          const b = await writeSitemap({ ...shared, entries: paths(5), write });
          assert.deepStrictEqual(
            new Map([...files].sort(([x], [y]) => (x < y ? -1 : 1))),
            await folder(dir)
          );
          assert.deepStrictEqual(b.files, [...files.keys()]);
          assert.deepStrictEqual({ ...a, files: b.files }, b);
          assert.deepStrictEqual(
            [...types],
            [gzip ? 'application/gzip' : 'application/xml']
          );
          const end = gzip ? '.xml.gz' : '.xml';
          assert.strictEqual(b.url, `${hostname}/sitemap${end}`);
          assert.ok(b.files.every((name) => name.endsWith(end)));
        }
      }
    });

    it('waits for each upload before it starts the next', async () => {
      const log: string[] = [];
      await writeSitemap({
        hostname,
        entries: paths(5),
        limit: 2,
        write: async (name) => {
          log.push(`start ${name}`);
          await setImmediate();
          log.push(`end ${name}`);
        },
      });

      assert.deepStrictEqual(
        log,
        [
          'sitemap-0.xml',
          'sitemap-1.xml',
          'sitemap-2.xml',
          'sitemap.xml',
        ].flatMap((name) => [`start ${name}`, `end ${name}`])
      );
    });

    it('sends no index after a failed upload', async () => {
      const mine = new Error('503');
      const names: string[] = [];
      let isClosed = false;
      function* source(): Generator<string> {
        try {
          yield* paths(9);
        } finally {
          isClosed = true;
        }
      }
      await assert.rejects(
        writeSitemap({
          hostname,
          entries: source(),
          limit: 2,
          write: async (name) => {
            names.push(name);
            if (names.length === 3) throw mine;
          },
        }),
        (error) => error === mine
      );

      assert.deepStrictEqual(names, [
        'sitemap-0.xml',
        'sitemap-1.xml',
        'sitemap-2.xml',
      ]);
      assert.ok(isClosed);
    });

    it('asks for no other upload after an abort, also if one never ends', async () => {
      for (const upload of [never, setImmediate]) {
        const stop = new AbortController();
        const names: string[] = [];
        const written = writeSitemap({
          hostname,
          entries: paths(9),
          limit: 2,
          signal: stop.signal,
          write: async (name) => {
            names.push(name);
            if (names.length === 2) stop.abort();
            if (names.length === 2) await upload();
          },
        });
        await assert.rejects(written, isAbort);
        await setImmediate();
        await setImmediate();
        assert.deepStrictEqual(names, ['sitemap-0.xml', 'sitemap-1.xml']);
      }
    });

    it('loads no module for files', () => {
      const run = (target: string): string => {
        const { stdout, stderr } = spawnSync(
          process.execPath,
          [
            '--input-type=module',
            '-e',
            `import { registerHooks } from 'node:module';
             const loaded = [];
             registerHooks({ resolve(name, context, next) { loaded.push(name); return next(name, context); } });
             const { writeSitemap } = await import('sitemap/files');
             await writeSitemap({ hostname: 'https://example.com', entries: ['/a', '/b'], limit: 1, gzip: true, ${target} });
             console.log(loaded.filter((name) => /^node:|^(fs|path|zlib|stream)\\b/.test(name)).join());`,
          ],
          { encoding: 'utf8' }
        );
        assert.strictEqual(stderr, '');
        return stdout.trim();
      };
      assert.strictEqual(run('write: async () => {}'), '');
      assert.match(
        run(`dir: (await import('node:os')).tmpdir() + '/sitemap-hooks'`),
        /node:fs/
      );
    });
  });

  describe('with `dir`', () => {
    it('leaves a file that would stay the same', async (t) => {
      const dir = temporaryFolder(t);
      const inodes = async (): Promise<number[]> =>
        Promise.all(
          (await readdir(dir)).sort().map(async (n) => {
            const { ino, mtimeMs } = await stat(join(dir, n));
            return ino + mtimeMs;
          })
        );
      // Over 64 KB, with a difference only at the end
      const list = [...paths(6000)];
      const run = (entries: string[]): Promise<unknown> =>
        writeSitemap({ hostname, entries, dir, limit: 3000 });
      await run(list);
      const before = await inodes();
      await run(list);
      assert.deepStrictEqual(await inodes(), before);
      await run([...list.slice(0, -1), '/p/6xxx']);
      const after = await inodes();
      assert.deepStrictEqual(
        after.map((one, i) => one === before[i]),
        [true, false, true]
      );

      assert.match(
        String((await folder(dir)).get('sitemap-1.xml')),
        /6xxx<\/loc><\/url><\/urlset>$/
      );
    });

    it('leaves the last files in place when a run fails', async (t) => {
      const dir = temporaryFolder(t);
      const options = { hostname, dir, limit: 3 };
      await writeSitemap({ ...options, entries: paths(10) });
      const before = await folder(dir);
      for (const failAt of [1, 8]) {
        await assert.rejects(
          writeSitemap({ ...options, entries: paths(10, failAt) }),
          { message: 'db lost' }
        );
        assert.deepStrictEqual(await folder(dir), before);
      }
    });

    it('leaves the last index in place if a sitemap cannot be moved', async (t) => {
      const dir = temporaryFolder(t);
      await writeFile(join(dir, 'sitemap.xml'), 'old');
      await mkdir(join(dir, 'sitemap-1.xml', 'blocker'), { recursive: true });
      await assert.rejects(
        writeSitemap({ hostname, entries: paths(4), dir, limit: 2 })
      );
      assert.strictEqual((await readdir(dir)).length, 3);
      assert.strictEqual(
        await readFile(join(dir, 'sitemap.xml'), 'utf8'),
        'old'
      );
    });

    it('makes no folder if there is nothing to put in it', async (t) => {
      const dir = join(temporaryFolder(t), 'new');
      await assert.rejects(
        writeSitemap({ hostname, entries: [''], dir }),
        TypeError
      );
      assert.ok(!existsSync(dir));
    });
  });

  describe('when it is stopped', () => {
    it('stops even if the source never answers, and leaves nothing', async (t) => {
      const dir = temporaryFolder(t);
      for (const before of [0, 5]) {
        const stop = new AbortController();
        const { promise, send } = signalled();
        async function* source(): AsyncGenerator<string> {
          yield* paths(before);
          send();
          await never();
        }
        const written = writeSitemap({
          hostname,
          entries: source(),
          dir,
          limit: 2,
          signal: stop.signal,
        });
        await promise;
        stop.abort();
        await assert.rejects(written, isAbort);
        assert.deepStrictEqual(await readdir(dir), []);
      }
    });

    it('leaves no file open', () => {
      const { stdout, stderr } = spawnSync(
        process.execPath,
        [
          '--expose-gc',
          '--input-type=module',
          '-e',
          `import { mkdtempSync, rmSync } from 'node:fs';
           import { tmpdir } from 'node:os';
           import { setTimeout as sleep } from 'node:timers/promises';
           import { writeSitemap } from 'sitemap/files';
           const dir = mkdtempSync(tmpdir() + '/sitemap-files-');
           const stop = new AbortController();
           const written = writeSitemap({
             hostname: 'https://example.com', dir, signal: stop.signal,
             entries: (async function* () { yield '/a'; await new Promise(() => {}); })(),
           }).catch((error) => error.name);
           await sleep(50);
           stop.abort();
           console.log(await written);
           for (let i = 0; i < 5; i++) { gc(); await sleep(5); }
           rmSync(dir, { recursive: true });`,
        ],
        { encoding: 'utf8' }
      );
      assert.strictEqual(stdout, 'AbortError\n');
      assert.strictEqual(stderr, '');
    });

    it('closes a stalled stream', async (t) => {
      const dir = temporaryFolder(t);
      const stop = new AbortController();
      const source = new Readable({ objectMode: true, read: () => undefined });
      source.push('/p/1');
      const web = signalled();
      const streams = [
        source,
        new ReadableStream<string>({ cancel: () => web.send() }),
      ];
      const runs = streams.map((entries) =>
        writeSitemap({
          hostname,
          entries: entries as Entries,
          dir,
          signal: stop.signal,
        })
      );
      while (source.readableLength > 0) await setImmediate();
      stop.abort();
      await Promise.all(runs.map((run) => assert.rejects(run, isAbort)));
      assert.ok(source.destroyed);
      await web.promise;
    });

    it('closes a source that arrives late', { timeout: 5000 }, async () => {
      const { promise: released, send: release } = signalled();
      async function* rows(): AsyncGenerator<string> {
        try {
          yield* paths(1_000_000);
        } finally {
          release();
        }
      }
      const stream = Readable.from(paths(1_000_000));
      const closed = once(stream, 'close');
      for (const source of [stream, rows()]) {
        const stop = new AbortController();
        let arrive = (): void => undefined;
        const written = writeSitemap({
          hostname,
          entries: () =>
            new Promise<Entries>((resolve) => {
              arrive = () => resolve(source);
            }),
          write: () => assert.fail('wrote a file'),
          signal: stop.signal,
        });
        await setImmediate();
        stop.abort();
        await assert.rejects(written, isAbort);
        arrive();
      }
      await Promise.all([closed, released]);
    });

    it('reads nothing if the signal was used before', async () => {
      await assert.rejects(
        writeSitemap({
          hostname,
          entries: () => assert.fail('asked'),
          write: () => assert.fail('wrote'),
          signal: AbortSignal.abort(),
        }),
        isAbort
      );
    });
  });

  it('waits for the cleanup of a source that it leaves', async () => {
    let isClean = false;
    async function* source(): AsyncGenerator<string> {
      try {
        yield '/a';
        yield '';
      } finally {
        await setImmediate();
        isClean = true;
      }
    }
    await assert.rejects(
      writeSitemap({ hostname, entries: source(), write: async () => {} }),
      TypeError
    );
    assert.ok(isClean);
  });

  it('gives the first error, and not one of the cleanup', async () => {
    const mine = new Error('mine');
    const source = (step: () => { done: false; value: string }): Entries => ({
      [Symbol.asyncIterator]: () => ({
        next: async () => step(),
        return: async () => {
          throw new Error('cleanup');
        },
      }),
    });
    const write = async (): Promise<void> => {};
    for (const [entries, message] of [
      [source(() => ({ done: false, value: '' })), /must be a full URL/],
      [
        source(() => {
          throw mine;
        }),
        /mine/,
      ],
    ] as const) {
      await assert.rejects(writeSitemap({ hostname, entries, write }), message);
      await assert.rejects(renderSitemap({ hostname, entries }), message);
    }
  });

  it('waits for an iterator that has promises of its own', async () => {
    const list = paths(3);
    const entries = {
      [Symbol.asyncIterator]: () => ({
        next: () => {
          const result = list.next();
          return {
            then: (done: (value: unknown) => void) => {
              done(result);
            },
          };
        },
      }),
    } as unknown as Entries;
    const { text, write } = bucket();
    await writeSitemap({ hostname, entries, write });
    assert.strictEqual(locs(text('sitemap.xml')).length, 3);
  });

  it('says where the sitemaps are, and what crawlers need', async () => {
    const at = async (
      sitemapBase?: string,
      gzip = false
    ): Promise<[string, string, string]> => {
      const { text, write } = bucket();
      const { url, robotsTxt, needs } = await writeSitemap({
        hostname,
        entries: paths(2),
        limit: 1,
        write,
        gzip,
        ...(sitemapBase !== undefined && { sitemapBase }),
      });
      assert.strictEqual(robotsTxt, `Sitemap: ${url}`);
      if (gzip) return [url, needs, ''];
      return [url, needs, locs(text('sitemap.xml'))[1]];
    };
    for (const [base, url, needs] of [
      [undefined, `${hostname}/`, 'nothing'],
      [`${hostname}/`, `${hostname}/`, 'nothing'],
      ['/maps', `${hostname}/maps/`, 'search-console'],
      ['/maps/', `${hostname}/maps/`, 'search-console'],
      ['https://cdn.example.com/s', 'https://cdn.example.com/s/', 'robots.txt'],
      ['http://example.com', 'http://example.com/', 'robots.txt'],
    ] as const) {
      assert.deepStrictEqual(await at(base), [
        `${url}sitemap.xml`,
        needs,
        `${url}sitemap-1.xml`,
      ]);
    }
    assert.strictEqual(
      (await at('/maps', true))[0],
      `${hostname}/maps/sitemap.xml.gz`
    );
    for (const bad of [
      'maps',
      'cdn.example.com/',
      '//cdn.example.com/',
      '/a?b',
      '',
    ]) {
      await assert.rejects(at(bad), /sitemapBase/, bad);
    }
  });

  it('reports a page on another host once, and no sitemap', async () => {
    const heard: Issue[] = [];
    await writeSitemap({
      hostname,
      sitemapBase: 'https://cdn.example.com/',
      entries: [
        '/a',
        'https://b.example.com/1',
        '/b',
        'https://b.example.com/2',
      ],
      limit: 1,
      write: async () => {},
      onIssue: (issue) => {
        heard.push(issue);
      },
    });

    assert.deepStrictEqual(
      heard.map(({ effect, url }) => [effect, url]),
      [['warning', 'https://b.example.com/1']]
    );
  });

  it('counts the news of each sitemap', async () => {
    const heard: Issue[] = [];
    const entries = Array.from({ length: 2002 }, (_, i) => ({
      url: `/n/${i}`,
      news: {
        title: 'T',
        publication: { name: 'N', language: 'en' },
        publication_date: new Date(),
      },
    }));
    const run = (limit: number): Promise<unknown> =>
      writeSitemap({
        hostname,
        entries,
        limit,
        write: async () => {},
        onIssue: (issue) => {
          heard.push(issue);
        },
      });
    await run(1000);
    assert.deepStrictEqual(heard, []);
    await run(1001);
    assert.deepStrictEqual(
      heard.map(({ path, url }) => [path, url]),
      [
        ['news', '/n/1000'],
        ['news', '/n/2001'],
      ]
    );
  });

  it('leaves out bad pages only with `skipInvalid`, and never all of them', async () => {
    const run = async (
      entries: SitemapEntry[],
      skipInvalid: boolean
    ): Promise<[number, number]> => {
      const { files, write } = bucket();
      const { count } = await writeSitemap({
        hostname,
        entries,
        limit: 2,
        skipInvalid,
        write,
        onIssue: () => undefined,
      });
      return [count, files.size];
    };
    // A bad page doesn't take a place in a sitemap, or start one
    assert.deepStrictEqual(await run(['', '/a', 'b', '/c', ''], true), [2, 1]);
    await assert.rejects(run(['/a', ''], false), TypeError);
    await assert.rejects(run(['', 'b'], true), /No entry is usable.* 2 /);
  });

  it('checks the options before it reads anything', async () => {
    const entries = (): never => assert.fail('asked');
    const write = async (): Promise<void> => {};
    const refused = async (
      options: object,
      name: string,
      message: RegExp
    ): Promise<void> => {
      await assert.rejects(
        writeSitemap({ hostname, entries, write, ...options }),
        { name, message },
        JSON.stringify(options)
      );
    };
    for (const limit of [0, -1, 1.5, NaN, 50_001, '10']) {
      await refused({ limit }, 'RangeError', /limit/);
    }
    for (const maxBytes of [0, 1.5, 52_428_801]) {
      await refused({ maxBytes }, 'RangeError', /maxBytes/);
    }
    await refused({ hostname: 'example.com' }, 'TypeError', /hostname/);
    await refused({ hostname: `${hostname}/blog` }, 'TypeError', /hostname/);
    await refused({ xslUrl: 'a.xsl' }, 'TypeError', /xslUrl/);
    await refused({ dir: 'x' }, 'TypeError', /either dir or write/);
    await refused({ write: undefined }, 'TypeError', /either dir or write/);
    await refused({ write: undefined, dir: '' }, 'TypeError', /dir/);
    await refused({ write: 'x' }, 'TypeError', /write/);
    await refused({ entries: 'urls.txt' }, 'TypeError', /readLines/);
  });

  it('refuses both targets, or neither, in the types', () => {
    const write = async (): Promise<void> => {};
    // @ts-expect-error both
    const both: Target = { dir: 'x', write };
    // @ts-expect-error neither
    const neither: Target = {};
    assert.ok(both && neither);
  });

  it('lists 50,000 sitemaps at most', async () => {
    let written = 0;
    await assert.rejects(
      writeSitemap({
        hostname,
        entries: paths(50_001),
        limit: 1,
        write: async () => {
          written++;
        },
      }),
      /more than 50000 sitemaps/
    );
    assert.strictEqual(written, 50_000);
  });

  it('writes a set that can be read back', async () => {
    const { files, write } = bucket();
    const { url } = await writeSitemap({
      hostname,
      entries: paths(250),
      limit: 100,
      gzip: true,
      write,
    });
    let count = 0;
    const set = readSet(url, (one) => [
      files.get(one.slice(hostname.length + 1))!,
    ]);
    for await (const page of set) {
      assert.strictEqual(page.url, `${hostname}/p/${++count}`);
    }
    assert.strictEqual(count, 250);
  });
});
