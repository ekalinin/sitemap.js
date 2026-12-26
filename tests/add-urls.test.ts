import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile as execFileCb } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFile = promisify(execFileCb);

const example = path.resolve(import.meta.dirname!, '../examples/add-urls.js');

const LIMIT = 100;
const FULL_SITEMAP_MARK = '<!-- written before this run -->';

const pages = (from: number, to: number): string[] =>
  Array.from(
    { length: to - from },
    (_, i) => `https://example.com/page-${from + i}`
  );

const locs = (xml: string): string[] =>
  [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);

describe('add-urls example', () => {
  let root: string;
  let dir: string;

  const read = (name: string): string =>
    fs.readFileSync(path.join(dir, name), 'utf8');

  const files = (): Record<string, string> =>
    Object.fromEntries(
      fs
        .readdirSync(dir)
        .sort()
        .map((name) => [name, read(name)])
    );

  const addUrls = async (lines: string[]): Promise<void> => {
    const newUrls = path.join(root, 'new-urls.txt');
    fs.writeFileSync(newUrls, lines.join('\n'));
    await execFile(process.execPath, [example, dir, newUrls, String(LIMIT)]);
  };

  const assertFails = (lines: string[], message: RegExp): Promise<void> =>
    assert.rejects(addUrls(lines), (err: { code: number; stderr: string }) => {
      assert.strictEqual(err.code, 1);
      assert.match(err.stderr, message);
      return true;
    });

  const assertSet = (urls: string[], counts: number[]): void => {
    const names = counts.map((_, i) => `sitemap-${i}.xml`);
    assert.deepStrictEqual(
      locs(read('sitemap-index.xml')),
      names.map((name) => `https://example.com/${name}`)
    );

    assert.deepStrictEqual(
      fs.readdirSync(dir).sort(),
      [...names, 'sitemap-index.xml'].sort()
    );
    const written = names.map((name) => locs(read(name)));
    assert.deepStrictEqual(
      written.map((sitemap) => sitemap.length),
      counts
    );
    assert.deepStrictEqual(written.flat(), urls);
  };

  const mark = (name: string): void =>
    fs.appendFileSync(path.join(dir, name), FULL_SITEMAP_MARK);

  const assertNotRewritten = (name: string): void =>
    assert.ok(read(name).endsWith(FULL_SITEMAP_MARK), `${name} was rewritten`);

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-add-urls-'));
    dir = path.join(root, 'public');
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('creates the set, fills the last sitemap, then starts new ones', async () => {
    await addUrls(pages(0, 250));
    assertSet(pages(0, 250), [100, 100, 50]);
    mark('sitemap-0.xml');
    mark('sitemap-1.xml');

    await addUrls(pages(250, 280));
    assertSet(pages(0, 280), [100, 100, 80]);

    await addUrls(pages(280, 420));
    assertSet(pages(0, 420), [100, 100, 100, 100, 20]);
    assertNotRewritten('sitemap-0.xml');
    assertNotRewritten('sitemap-1.xml');
  });

  it('starts a new sitemap when the last one is full', async () => {
    await addUrls(pages(0, 100));
    mark('sitemap-0.xml');
    await addUrls(pages(100, 101));
    assertSet(pages(0, 101), [100, 1]);
    assertNotRewritten('sitemap-0.xml');
  });

  it('keeps the fields of existing entries and index items', async () => {
    const entry = {
      url: 'https://example.com/',
      lastmod: '2026-01-02T03:04:05.000Z',
      links: [{ lang: 'fr', url: 'https://example.com/fr' }],
    };
    await addUrls([...pages(0, 100), JSON.stringify(entry)]);
    const [firstItem] = read('sitemap-index.xml').split('</sitemap>');
    const existing = read('sitemap-1.xml').replace('</urlset>', '');
    assert.ok(existing.includes('hreflang="fr"'));

    await addUrls(pages(100, 101));
    assert.ok(read('sitemap-1.xml').startsWith(existing));
    assert.ok(read('sitemap-index.xml').startsWith(firstItem));
  });

  it('writes nothing when there are no URLs', async () => {
    await addUrls([]);
    assert.deepStrictEqual(files(), {});
  });

  describe('leaves the existing files unchanged', () => {
    const lastSitemap = 'sitemap-2.xml';
    const cases: {
      when: string;
      prepare?: () => void;
      lines?: string[];
      message: RegExp;
    }[] = [
      {
        when: 'the last sitemap is malformed',
        prepare: () =>
          fs.writeFileSync(
            path.join(dir, lastSitemap),
            read(lastSitemap).replace('</urlset>', '')
          ),
        message: /Unclosed root tag/,
      },
      {
        when: 'the last sitemap has an element that the parser would drop',
        prepare: () =>
          fs.writeFileSync(
            path.join(dir, lastSitemap),
            read(lastSitemap).replace('</url>', '<rank>1</rank></url>')
          ),
        message: /rank/,
      },
      {
        when: 'the last sitemap is missing',
        prepare: () => fs.rmSync(path.join(dir, lastSitemap)),
        message: /ENOENT/,
      },
      {
        when: 'the index lists other sitemaps',
        prepare: () =>
          fs.writeFileSync(
            path.join(dir, 'sitemap-index.xml'),
            read('sitemap-index.xml').replace('sitemap-1.xml', 'news.xml')
          ),
        message: /must list every sitemap in order/,
      },
      {
        when: 'the index is missing',
        prepare: () => fs.rmSync(path.join(dir, 'sitemap-index.xml')),
        message: /must list every sitemap in order/,
      },
      {
        when: 'only the index and the first sitemap are missing',
        prepare: () => {
          fs.rmSync(path.join(dir, 'sitemap-index.xml'));
          fs.rmSync(path.join(dir, 'sitemap-0.xml'));
        },
        lines: pages(250, 600),
        message: /must list every sitemap in order/,
      },
      {
        when: 'the index does not list a sitemap in the folder',
        prepare: () =>
          fs.copyFileSync(
            path.join(dir, lastSitemap),
            path.join(dir, 'sitemap-4.xml')
          ),
        lines: pages(250, 600),
        message: /must list every sitemap in order/,
      },
      {
        when: 'reading the new URLs fails after new sitemaps are written',
        lines: [...pages(250, 600), '{"url":'],
        message: /JSON/,
      },
    ];

    for (const { when, prepare, lines = pages(250, 280), message } of cases) {
      it(`when ${when}`, async () => {
        await addUrls(pages(0, 250));
        prepare?.();
        const before = files();
        await assertFails(lines, message);
        assert.deepStrictEqual(files(), before);
      });
    }

    it('when a finished file cannot be moved, and works after the new sitemap is deleted', async () => {
      await addUrls(pages(0, 250));
      const before = files();
      const obstacle = path.join(dir, 'sitemap-3.xml');
      fs.mkdirSync(obstacle);
      await assertFails(pages(250, 410), /rename/);
      fs.rmdirSync(obstacle);
      const { 'sitemap-4.xml': unlisted, ...after } = files();
      assert.strictEqual(locs(unlisted).length, 10);
      assert.deepStrictEqual(after, before);

      fs.rmSync(path.join(dir, 'sitemap-4.xml'));
      await addUrls(pages(250, 410));
      assertSet(pages(0, 410), [100, 100, 100, 100, 10]);
    });
  });
});
