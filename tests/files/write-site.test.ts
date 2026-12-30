import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { writeSite, writeSiteIndex, type Target } from 'sitemap/files';
import {
  byId,
  defineSitemap,
  type Part,
  type Site,
  type SiteOptions,
} from 'sitemap/site';
import type { Entries } from 'sitemap/xml';
import {
  bucket,
  folder,
  hostname,
  locs,
  signalled,
  temporaryFolder,
} from './helpers.ts';

const quiet = { skipInvalid: true, onIssue: () => undefined };
const define = (
  sitemaps: SiteOptions['sitemaps'],
  options: Partial<SiteOptions> = {}
): Site => defineSitemap({ hostname, sitemaps, ...options });

/** Groups of ten rows. `path` makes the address of one. */
const rows = (
  ids: () => number[],
  path = (id: number): string => `/p/${id}`,
  options: Partial<SiteOptions> = {}
): Site =>
  define(
    {
      p: byId({
        size: 10,
        groups: (size) =>
          [...new Set(ids().map((id) => Math.floor(id / size)))].map((n) => ({
            n,
          })),
        entries: ({ first, last }) =>
          ids()
            .filter((id) => id >= first && id <= last)
            .map(path),
      }),
    },
    options
  );
const range = (length: number): number[] => Array.from({ length }, (_, i) => i);
const isAbort = { name: 'AbortError' };

describe('writeSite', () => {
  it('writes what the site answers', async (t) => {
    const site = define({
      pages: ['/', '/a'],
      months: {
        keys: () => [{ key: '2026-12', lastmod: '2026-12-01' }],
        entries: () => ['/m'],
      },
    });
    const dir = temporaryFolder(t);
    const names = ['sitemap-pages.xml', 'sitemap-months.2026-12.xml'];
    const written = await writeSite(site, { dir });
    assert.deepStrictEqual(written, {
      ...site.submission,
      files: [...names, 'sitemap.xml'].map((name) => join(dir, name)),
      count: 3,
    });
    const files = await folder(dir);
    assert.strictEqual(files.size, 3);
    for (const [name, content] of files) {
      const answer = await site.fetch(new Request(`${hostname}/${name}`));
      assert.strictEqual(String(content), await answer.text(), name);
    }

    const store = bucket();
    const uploaded = await writeSite(site, { write: store.write });
    assert.deepStrictEqual(uploaded.files, [...names, 'sitemap.xml']);
    assert.deepStrictEqual([...store.files.keys()], uploaded.files);
    assert.deepStrictEqual(
      new Map([...store.files].sort(([a], [b]) => (a < b ? -1 : 1))),
      files
    );
    assert.deepStrictEqual([...store.types], ['application/xml']);
  });

  it('counts pages that declare a namespace themselves', async () => {
    const { text, write } = bucket();
    const { count } = await writeSite(
      define({
        a: range(5000).map((i) => ({
          url: `/${i}`,
          ...(i > 4000 && { img: '/i.png' }),
        })),
      }),
      { write }
    );
    assert.match(text('sitemap-a.xml'), /<url xmlns:image=/);
    assert.strictEqual(count, 5000);
  });

  it('counts pages in a sitemap of many chunks', async () => {
    const { text, write } = bucket();
    const { count } = await writeSite(
      define({ a: range(5000).map((i) => `/${i}`) }),
      { write }
    );
    assert.strictEqual(count, 5000);
    assert.strictEqual(locs(text('sitemap-a.xml')).length, 5000);
  });

  it('changes only the files that hold a changed page', async (t) => {
    const dir = temporaryFolder(t);
    let ids = range(35);
    const site = rows(() => ids);
    const inodes = async (): Promise<Map<string, number>> =>
      new Map(
        await Promise.all(
          (await readdir(dir)).map(async (name): Promise<[string, number]> => [
            name,
            (await stat(join(dir, name))).ino,
          ])
        )
      );
    await writeSite(site, { dir });
    const before = await inodes();
    ids = ids.filter((id) => id !== 5);
    await writeSite(site, { dir });
    const changed = [...(await inodes())].filter(
      ([name, ino]) => before.get(name) !== ino
    );
    assert.deepStrictEqual(
      changed.map(([name]) => name),
      ['sitemap-p.0.xml']
    );
  });

  it('leaves out a group with only a bad row, and goes on', async () => {
    const site = rows(
      () => range(21),
      (id) => (id === 20 ? 'bad' : `/p/${id}`),
      quiet
    );
    const { text, write } = bucket();
    const { count, files } = await writeSite(site, { write });
    assert.strictEqual(count, 20);
    assert.deepStrictEqual(files, [
      'sitemap-p.0.xml',
      'sitemap-p.1.xml',
      'sitemap.xml',
    ]);
    assert.strictEqual(locs(text('sitemap.xml')).length, 2);
  });

  it('leaves out a group that lost its pages', async () => {
    const site = define({
      p: {
        keys: () => ['a', 'gone', 'empty'].map((key) => ({ key })),
        entries: (key) =>
          key === 'gone' ? undefined : key === 'empty' ? [] : ['/a'],
      },
    });
    const { text, write } = bucket();
    const { files } = await writeSite(site, { write });
    assert.deepStrictEqual(files, ['sitemap-p.a.xml', 'sitemap.xml']);
    assert.deepStrictEqual(locs(text('sitemap.xml')), [
      `${hostname}/sitemap-p.a.xml`,
    ]);
  });

  it('fails if no page is usable, and writes nothing', async (t) => {
    const dir = join(temporaryFolder(t), 'new');
    const site = rows(
      () => range(30),
      () => 'bad',
      quiet
    );
    await assert.rejects(writeSite(site, { dir }), {
      name: 'TypeError',
      message: /None of the 3 sitemaps has a usable page/,
    });
    assert.ok(!existsSync(dir));
    // Without skipInvalid, the first bad page stops it
    const strict = rows(
      () => range(30),
      (id) => (id === 25 ? 'bad' : `/p/${id}`),
      { onIssue: () => undefined }
    );
    const { files, write } = bucket();
    await assert.rejects(writeSite(strict, { write }), TypeError);
    assert.ok(!files.has('sitemap.xml'));
  });

  it('leaves the last build in place when one fails', async (t) => {
    const dir = temporaryFolder(t);
    let isBroken = false;
    const site = define({
      a: ['/a'],
      b: function* () {
        yield '/b';
        if (isBroken) throw new Error('db lost');
      },
    });
    await writeSite(site, { dir });
    const before = await folder(dir);
    isBroken = true;
    await assert.rejects(writeSite(site, { dir }), { message: 'db lost' });
    assert.deepStrictEqual(await folder(dir), before);
  });

  it('reads one sitemap at a time, and closes each source', async () => {
    let open = 0;
    let most = 0;
    async function* source(): AsyncGenerator<string> {
      most = Math.max(most, ++open);
      try {
        yield '/a';
        await setImmediate();
        yield '/b';
      } finally {
        open--;
      }
    }
    const keys = (): { key: string }[] =>
      range(5).map((i) => ({ key: `${i}` }));
    const site = define({ k: { keys, entries: source } });
    await writeSite(site, { write: async () => undefined });
    assert.deepStrictEqual([open, most], [0, 1]);
    let uploads = 0;
    const write = async (): Promise<void> => {
      if (++uploads === 2) throw new Error('503');
    };
    await assert.rejects(writeSite(site, { write }), { message: '503' });
    assert.strictEqual(open, 0);
  });

  it('stops when the signal says so, also if a source never answers', async (t) => {
    const dir = temporaryFolder(t);
    const stop = new AbortController();
    const { promise, send } = signalled();
    const site = define({
      a: ['/a'],
      b: async function* () {
        yield '/b';
        send();
        await new Promise(() => undefined);
      },
    });
    const written = writeSite(site, { dir, signal: stop.signal });
    await promise;
    stop.abort();
    await assert.rejects(written, isAbort);
    assert.deepStrictEqual(await readdir(dir), []);
    for (const run of [
      writeSite(site, { dir, signal: stop.signal }),
      writeSiteIndex(site, {
        dir,
        files: ['sitemap-a.xml'],
        signal: stop.signal,
      }),
    ]) {
      await assert.rejects(run, isAbort);
    }
  });

  it('stops reading and closes the source after the signal', async () => {
    const stop = new AbortController();
    const { promise: closed, send: close } = signalled();
    let read = 0;
    const site = define({
      a: function* () {
        try {
          for (; read < 40_000; read++) {
            if (read === 10) stop.abort();
            yield `/${read}`;
          }
        } finally {
          close();
        }
      },
    });
    const uploaded: string[] = [];
    await assert.rejects(
      writeSite(site, {
        write: async (name) => {
          uploaded.push(name);
        },
        signal: stop.signal,
      }),
      isAbort
    );
    await closed;
    assert.ok(read < 20_000, String(read));
    assert.deepStrictEqual(uploaded, []);
  });

  it('closes each source after the signal, also one that never answers', async (t) => {
    const dir = temporaryFolder(t);
    const node = (): [Readable, () => boolean] => {
      const stream = new Readable({ objectMode: true, read() {} });
      return [stream, () => stream.destroyed];
    };
    const web = (): [ReadableStream<string>, () => boolean] => {
      let isClosed = false;
      const stream = new ReadableStream<string>({
        cancel() {
          isClosed = true;
        },
      });
      return [stream, () => isClosed];
    };
    for (const make of [node, web]) {
      const sites: Record<string, (source: never) => SiteOptions['sitemaps']> =
        {
          entries: (source) => ({ a: () => source }),
          keys: (source) => ({ a: { keys: () => source, entries: () => [] } }),
          groups: (source) => ({
            a: byId({ groups: () => source, entries: () => [] }),
          }),
        };
      for (const [name, sitemaps] of Object.entries(sites)) {
        const [source, isClosed] = make();
        const site = define(sitemaps(source as never));
        await assert.rejects(
          writeSite(site, { dir, signal: AbortSignal.timeout(20) }),
          { name: 'TimeoutError' }
        );
        await setImmediate();
        assert.ok(isClosed(), `${name} of ${make.name}`);
      }
      const [source, isClosed] = make();
      const site = define({
        a: { keys: () => source as never, entries: () => [] },
      });
      await assert.rejects(
        writeSiteIndex(site, {
          dir,
          files: ['sitemap-a.b.xml'],
          signal: AbortSignal.timeout(20),
        }),
        { name: 'TimeoutError' }
      );
      await setImmediate();
      assert.ok(isClosed(), `index of ${make.name}`);
    }
  });

  it('closes a source that comes only after the signal', async (t) => {
    const stream = new Readable({ objectMode: true, read() {} });
    const { promise, send } = signalled();
    const site = define({
      a: async () => {
        await promise;
        return stream;
      },
    });
    await assert.rejects(
      writeSite(site, {
        dir: temporaryFolder(t),
        signal: AbortSignal.timeout(20),
      }),
      { name: 'TimeoutError' }
    );
    send();
    await setImmediate();
    await setImmediate();
    assert.ok(stream.destroyed);
  });

  it('closes the source if the folder can not be made', async (t) => {
    const file = join(temporaryFolder(t), 'file');
    await writeFile(file, '');
    let isClosed = false;
    const site = define({
      a: function* () {
        try {
          for (const id of range(5000)) yield `/${id}`;
        } finally {
          isClosed = true;
        }
      },
    });
    await assert.rejects(writeSite(site, { dir: file }), { code: 'EEXIST' });
    assert.ok(isClosed);
  });

  it('keeps names that differ only by case apart, or fails', async (t) => {
    const pages: Record<string, string[]> = { ab: ['/1', '/2'], AB: ['/3'] };
    const keyed = define({
      k: {
        keys: () => Object.keys(pages).map((key) => ({ key })),
        entries: (key) => pages[key],
      },
    });
    const named = define({ Books: ['/1'], books: ['/2', '/3'] });
    const dir = temporaryFolder(t);
    await writeFile(join(dir, 'case'), '');
    const ignoresCase = existsSync(join(dir, 'CASE'));
    for (const site of [keyed, named]) {
      const runs = [
        () => writeSite(site, { dir }),
        async () => {
          const files: string[] = [];
          for (const part of [
            '1/7',
            '2/7',
            '3/7',
            '4/7',
            '5/7',
            '6/7',
            '7/7',
          ]) {
            files.push(
              ...(await writeSite(site, { dir, part: part as Part })).files
            );
          }
          return writeSiteIndex(site, { dir, files });
        },
      ];
      for (const run of runs) {
        if (ignoresCase) {
          await assert.rejects(run, (error: Error) => {
            assert.ok(error instanceof TypeError);
            assert.ok(error.message.startsWith(`${dir} `), error.message);
            assert.match(
              error.message,
              /can't hold both sitemap-\S+ and sitemap-\S+/
            );
            return true;
          });
          assert.ok(!existsSync(join(dir, 'sitemap.xml')));
        } else {
          await run();
          const stored = await folder(dir);
          const listed = locs(String(stored.get('sitemap.xml')));
          assert.strictEqual(
            listed.flatMap((url) =>
              locs(String(stored.get(url.slice(hostname.length + 1))))
            ).length,
            3
          );
          await rm(join(dir, 'sitemap.xml'));
        }
      }
      // Storage tells them apart
      const { files, write } = bucket();
      await writeSite(site, { write });
      assert.strictEqual(files.size, 3);
    }
  });

  it('lists what it wrote, also if the keys change before the index', async () => {
    let looks = 0;
    const site = define({
      k: {
        keys: () =>
          (++looks % 2 === 1 ? ['a', 'b'] : ['a']).map((key) => ({
            key,
            lastmod: '2026-12-01',
          })),
        entries: (key) => [`/${key}`],
      },
    });
    const wanted = ['a', 'b'].map((key) => `${hostname}/sitemap-k.${key}.xml`);
    const one = bucket();
    await writeSite(site, { write: one.write });
    assert.deepStrictEqual(locs(one.text('sitemap.xml')), wanted);

    const { text, write } = bucket();
    const { files } = await writeSite(site, { write, part: '1/1' });
    await writeSiteIndex(site, { write, files });
    assert.deepStrictEqual(locs(text('sitemap.xml')), wanted);
  });

  it('fails if the whole site has no page, and keeps the last build', async (t) => {
    const dir = temporaryFolder(t);
    await writeSite(define({ pages: ['/a'], b: ['/b'] }), { dir });
    const before = await folder(dir);
    const bad = { keys: () => [{ key: 'a' }], entries: () => ['bad'] };
    const sites: SiteOptions['sitemaps'][] = [
      { pages: [] },
      { pages: [], b: bad },
    ];
    for (const sitemaps of sites) {
      await assert.rejects(writeSite(define(sitemaps, quiet), { dir }), {
        name: 'TypeError',
        message: /None of the \d sitemaps has a usable page/,
      });
      assert.deepStrictEqual(await folder(dir), before);
    }
    // One empty section is fine, if another has a page
    const { text, write } = bucket();
    const { count } = await writeSite(define({ pages: [], b: ['/b'] }), {
      write,
    });
    assert.strictEqual(count, 1);
    assert.strictEqual(locs(text('sitemap.xml')).length, 2);
  });

  it('fails if there are no keys, and keeps the last build', async (t) => {
    const dir = temporaryFolder(t);
    let ids = range(20);
    const site = rows(() => ids);
    await writeSite(site, { dir });
    const before = await folder(dir);
    ids = [];
    await assert.rejects(writeSite(site, { dir }), {
      name: 'TypeError',
      message: /has no sitemaps/,
    });
    assert.deepStrictEqual(await folder(dir), before);
    assert.deepStrictEqual(
      (await writeSite(site, { dir, part: '1/2' })).files,
      []
    );
  });

  it('needs one target', async () => {
    const site = define({ a: ['/a'] });
    const files = ['sitemap-a.xml'];
    for (const target of [
      {},
      { dir: 'x', write: async () => {} },
    ] as unknown as Target[]) {
      await assert.rejects(writeSite(site, target), /either dir or write/);
      await assert.rejects(
        writeSiteIndex(site, { ...target, files }),
        /either dir or write/
      );
    }
  });
});

describe('writeSiteIndex', () => {
  it('fails if the site lacks a sitemap that a job wrote', async (t) => {
    const dir = temporaryFolder(t);
    const site = define({
      a: ['/a'],
      b: { keys: () => [], entries: () => [] },
    });
    await writeSite(site, { dir });
    const before = await folder(dir);
    for (const name of [
      'sitemap-old.xml',
      'sitemap-b.xml',
      'sitemap-a.k.xml',
    ]) {
      await assert.rejects(
        writeSiteIndex(site, { dir, files: ['sitemap-a.xml', name] }),
        { name: 'TypeError', message: new RegExp(`The site has no ${name}`) }
      );
      assert.deepStrictEqual(await folder(dir), before);
    }
    // The list of a whole build has the index too, and a repeated part repeats its files
    const files = ['x/sitemap-a.xml', 'sitemap-a.xml', 'sitemap.xml'];
    await writeSiteIndex(site, { dir, files });
  });

  const parts: Part[] = ['1/3', '2/3', '3/3'];

  it('lists only the files that the jobs wrote, in any order', async (t) => {
    for (const order of [parts, parts.toReversed()]) {
      const dir = temporaryFolder(t);
      let ids = range(100);
      const site = rows(() => ids);
      const files: string[] = [];
      for (const part of order) {
        files.push(...(await writeSite(site, { dir, part })).files);
        // New rows arrive between the jobs
        ids = range(ids.length + 45);
      }
      assert.ok(!existsSync(join(dir, 'sitemap.xml')));
      const { files: made, ...submission } = await writeSiteIndex(site, {
        dir,
        files,
      });
      assert.deepStrictEqual(made, [join(dir, 'sitemap.xml')]);
      assert.deepStrictEqual(submission, site.submission);
      const stored = await folder(dir);
      const listed = locs(String(stored.get('sitemap.xml'))).map((url) =>
        url.slice(hostname.length + 1)
      );
      assert.strictEqual(listed.length, files.length);
      const pages = listed.flatMap((name) => locs(String(stored.get(name))));
      assert.strictEqual(new Set(pages).size, pages.length);
      // Every row from before the jobs is there
      for (const id of range(100)) {
        assert.ok(pages.includes(`${hostname}/p/${id}`), String(id));
      }
    }
  });

  it('gives what one job gives', async () => {
    const site = rows(() => range(95));
    const whole = bucket();
    const { count } = await writeSite(site, { write: whole.write });
    const shared = bucket();
    const jobs = await Promise.all(
      parts.map((part) => writeSite(site, { write: shared.write, part }))
    );
    assert.strictEqual(
      jobs.reduce((sum, job) => sum + job.count, 0),
      count
    );

    await writeSiteIndex(site, {
      write: shared.write,
      files: jobs.flatMap((job) => job.files),
    });
    const sorted = (files: Map<string, Buffer>): [string, Buffer][] =>
      [...files].sort(([a], [b]) => (a < b ? -1 : 1));
    assert.deepStrictEqual(sorted(shared.files), sorted(whole.files));
  });

  it('takes names, and paths of both kinds', async () => {
    const site = define({ a: ['/'], b: ['/'], c: ['/'], d: ['/'] });
    const { text, write } = bucket();
    await writeSiteIndex(site, {
      write,
      files: new Set([
        'sitemap-a.xml',
        '/var/public/sitemap-b.xml',
        'C:\\public\\sitemap-c.xml',
      ]),
    });

    assert.deepStrictEqual(
      locs(text('sitemap.xml')),
      ['a', 'b', 'c'].map((name) => `${hostname}/sitemap-${name}.xml`)
    );
  });

  it('leaves it to the index to decide that nothing is usable', async (t) => {
    const site = define({ a: ['bad'] as Entries as string[] }, quiet);
    const { write } = bucket();
    const files: string[] = [];
    for (const part of parts) {
      files.push(...(await writeSite(site, { write, part })).files);
    }
    assert.deepStrictEqual(files, []);
    const dir = temporaryFolder(t);
    await assert.rejects(writeSiteIndex(site, { dir, files }), /No job wrote/);
    await assert.rejects(
      writeSiteIndex(site, { dir, files: ['public'] }),
      /The site has no public,/
    );

    await assert.rejects(
      writeSiteIndex(site, { dir, files: 'sitemap-a.xml' as never }),
      /not a string/
    );
    assert.deepStrictEqual(await readdir(dir), []);
  });
});
