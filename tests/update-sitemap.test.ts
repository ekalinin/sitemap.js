import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile as execFileCb } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFile = promisify(execFileCb);

const example = path.resolve(
  import.meta.dirname!,
  '../examples/update-sitemap.js'
);

const urlsetStart =
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';

const repeatedSitemap = (count: number): string =>
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
  '<url><loc>https://example.com/</loc></url>'.repeat(count) +
  '</urlset>';

const runExample = async (
  cwd: string
): Promise<{ stdout: string; stderr: string }> => {
  const { stdout, stderr } = await execFile(process.execPath, [example], {
    cwd,
    encoding: 'utf8',
  });
  return { stdout, stderr };
};

const assertFailureLeavesOriginal = async (
  xml: string,
  expectedStderr: string
): Promise<void> => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-example-'));
  const sitemapPath = path.join(dir, 'sitemap.xml');
  const original = Buffer.from(xml);
  fs.writeFileSync(sitemapPath, original);
  try {
    await assert.rejects(
      runExample(dir),
      (err: { code: number; stderr: string }) => {
        assert.strictEqual(err.code, 1);
        assert.ok(err.stderr.includes(expectedStderr));
        assert.ok(!err.stderr.includes('Unhandled'));
        return true;
      }
    );
    assert.deepStrictEqual(fs.readFileSync(sitemapPath), original);
    assert.deepStrictEqual(fs.readdirSync(dir), ['sitemap.xml']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

describe('update-sitemap example', () => {
  it('updates existing entries and appends new URLs after them', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-example-'));
    const sitemapPath = path.join(dir, 'sitemap.xml');
    const urls = [
      'https://roosterteeth.com/episode/rouletsplay-2018-goldeneye-source',
      'https://roosterteeth.com/episode/let-s-play-2018-minecraft-episode-310',
      'https://example.com/untouched',
    ];
    fs.writeFileSync(
      sitemapPath,
      urlsetStart +
        urls.map((url) => `<url><loc>${url}</loc></url>`).join('') +
        '</urlset>'
    );
    try {
      await runExample(dir);
      const updated = fs.readFileSync(sitemapPath, 'utf8');
      const locs = [...updated.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
        (match) => match[1]
      );
      assert.deepStrictEqual(locs, [
        ...urls,
        'http://example.com/foo/bir',
        'http://example.com/foo/bar',
      ]);

      assert.ok(
        updated.includes(`<loc>${urls[0]}</loc><changefreq>daily</changefreq>`)
      );

      assert.ok(
        updated.includes(`<loc>${urls[1]}</loc><changefreq>weekly</changefreq>`)
      );

      assert.deepStrictEqual(fs.readdirSync(dir), ['sitemap.xml']);

      fs.writeFileSync(sitemapPath, repeatedSitemap(49998));
      await runExample(dir);
      const full = fs.readFileSync(sitemapPath, 'utf8');
      assert.strictEqual(full.split('<url>').length - 1, 50000);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it(
    'fails without changing the original when it has more than 50,000 URLs',
    { timeout: 30000 },
    async () => {
      await assertFailureLeavesOriginal(
        repeatedSitemap(50001),
        'more than 50000 URLs'
      );
    }
  );

  it(
    'fails without changing the original when the total exceeds 50,000 URLs',
    { timeout: 30000 },
    async () => {
      await assertFailureLeavesOriginal(
        repeatedSitemap(49999),
        '50000 URL limit'
      );
    }
  );

  it('fails without changing the original when it has an invalid value', async () => {
    await assertFailureLeavesOriginal(
      urlsetStart +
        '<url><loc>https://example.com/</loc><priority>7</priority></url></urlset>',
      'Invalid priority'
    );
  });

  it('fails without changing the original when the XML is malformed', async () => {
    await assertFailureLeavesOriginal(
      urlsetStart + '<url><loc>https://example.com/</loc></url>',
      'Unclosed root tag'
    );
  });
});
