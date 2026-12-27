import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import util from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import {
  exec as execCb,
  execFileSync,
  spawn,
  spawnSync,
} from 'node:child_process';
import { LIMITS } from '../dist/index.js';
import pkg from '../package.json' with { type: 'json' };
import normalizedSample from './mocks/sampleconfig.normalized.json' with { type: 'json' };
import {
  DOWNLOAD_FAILS,
  VIDEO_SCHEMA,
  hasXMLLint,
  useStubSchemas,
  writeSchemaCatalog,
} from './util.ts';

const exec = util.promisify(execCb);

const isWindows = os.platform() === 'win32';

const skipWithoutXMLLint = hasXMLLint ? false : 'xmllint is not installed';

const txtxml =
  '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"><url><loc>https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-burnout-paradise-millionaires-club</loc></url><url><loc>https://roosterteeth.com/episode/achievement-hunter-achievement-hunter-endangered-species-walkthrough-</loc></url></urlset>';

const jsonxml = fs.readFileSync(
  path.resolve(import.meta.dirname!, './mocks/cli-urls.json.xml'),
  { encoding: 'utf8' }
);

useStubSchemas();

describe('cli', () => {
  it('prints its version when asked', async () => {
    const { stdout } = await exec('node ./dist/cli.js --version', {
      encoding: 'utf8',
    });
    assert.strictEqual(stdout, pkg.version + '\n');
  });

  it('prints a help doc when asked', async () => {
    const { stdout } = await exec('node ./dist/cli.js --help', {
      encoding: 'utf8',
    });
    assert.match(stdout, /--single-line-json[^\n]+one JSON array/);
  });

  it('accepts -h as an alias for --help', async () => {
    const { stdout } = await exec('node ./dist/cli.js -h', {
      encoding: 'utf8',
    });
    assert.ok(stdout.includes('--index-base-url'));
  });

  it('exits with code 2 on an unknown option', async () => {
    await assert.rejects(
      exec('node ./dist/cli.js --no-such-flag', { encoding: 'utf8' }),
      (err: { code: number; stderr: string }) => {
        assert.strictEqual(err.code, 2);
        assert.ok(err.stderr.includes('--no-such-flag'));
        return true;
      }
    );
  });

  it('exits with code 2 on a non-integer --limit', async () => {
    await assert.rejects(
      exec(
        'node ./dist/cli.js --index --limit=abc --index-base-url https://example.com/',
        { encoding: 'utf8' }
      ),
      (err: { code: number; stderr: string }) => {
        assert.strictEqual(err.code, 2);
        assert.ok(err.stderr.includes('--limit: Invalid limit "abc"'));
        return true;
      }
    );
  });

  for (const limit of ['0', '50001', '1e3', '0x10', '1.5']) {
    it(`exits with code 2 on an out-of-range --limit of ${limit}`, async () => {
      await assert.rejects(
        exec(
          `node ./dist/cli.js --index --limit=${limit} --index-base-url https://example.com/`,
          { encoding: 'utf8' }
        ),
        (err: { code: number; stderr: string }) => {
          assert.strictEqual(err.code, 2);
          assert.ok(err.stderr.includes('between 1 and 50000'));
          return true;
        }
      );
    });
  }

  it(
    'exits with code 1 without creating a sitemap file when --index-base-url is not http(s)',
    { skip: isWindows },
    async () => {
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-'));
      const cli = path.resolve('./dist/cli.js');
      try {
        await assert.rejects(
          exec(
            `echo "https://example.com/a" | node ${cli} --index --index-base-url ftp://example.com/`,
            { encoding: 'utf8', cwd }
          ),
          (err: { code: number; stderr: string }) => {
            assert.strictEqual(err.code, 1);
            assert.ok(err.stderr.includes('--index-base-url'));
            assert.ok(!err.stderr.includes('Unhandled'));
            return true;
          }
        );

        assert.strictEqual(
          fs.existsSync(path.join(cwd, 'sitemap-0.xml')),
          false
        );
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    }
  );

  it('accepts line separated urls', async () => {
    const { stdout } = await exec(
      'node ./dist/cli.js < ./tests/mocks/cli-urls.txt',
      { encoding: 'utf8' }
    );
    assert.strictEqual(stdout, txtxml);
  });

  it('prepends to existing xml', { skip: isWindows }, async () => {
    let threw = false;
    try {
      await exec(
        'echo "https://example.com/asdr32/" | node ./dist/cli.js --prepend ./tests/mocks/cli-urls.json.xml|grep \'https://example.com/asdr32/\''
      );
    } catch {
      threw = true;
    }
    assert.strictEqual(threw, false);
  });

  it(
    'writes every prepended entry before the new urls',
    { timeout: 30000, skip: isWindows },
    async () => {
      const { stdout } = await exec(
        'echo "https://example.com/new/" | node ./dist/cli.js --prepend ./tests/mocks/perf-data.xml',
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
      );
      const prepended = fs
        .readFileSync('./tests/mocks/perf-data.xml', 'utf8')
        .split('<url>').length;
      assert.strictEqual(stdout.split('<url>').length, prepended + 1);
      assert.ok(
        stdout.endsWith(
          '<url><loc>https://example.com/new/</loc></url></urlset>'
        )
      );
    }
  );

  it(
    'exits with code 1 when no url in the --prepend file can be read',
    { skip: isWindows },
    async () => {
      await assert.rejects(
        exec(
          'echo "https://example.com/new" | node ./dist/cli.js --prepend ./tests/mocks/wrong-namespace.xml',
          { encoding: 'utf8' }
        ),
        (err: { code: number; stdout: string; stderr: string }) => {
          assert.strictEqual(err.code, 1);
          assert.ok(err.stderr.includes('No URLs could be read'));
          assert.ok(!err.stdout.includes('</urlset>'));
          return true;
        }
      );
    }
  );

  it(
    'exits with code 1 when the --prepend file is missing',
    { skip: isWindows },
    async () => {
      await assert.rejects(
        exec(
          'echo "https://example.com/a" | node ./dist/cli.js --prepend ./tests/mocks/no-such-file.xml',
          { encoding: 'utf8' }
        ),
        (err: { code: number; stderr: string }) => {
          assert.strictEqual(err.code, 1);
          assert.ok(err.stderr.includes('ENOENT'));
          assert.ok(!err.stderr.includes('Unhandled'));
          return true;
        }
      );
    }
  );

  it('reports a missing file after --prepend without crashing', async () => {
    const { status, stderr } = spawnSync(
      process.execPath,
      [
        './dist/cli.js',
        '--prepend',
        './tests/mocks/perf-data.xml',
        'no-such-file.txt',
      ],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    );
    assert.match(stderr, /^ENOENT: .*no-such-file\.txt'$/m);
    assert.doesNotMatch(stderr, /Unhandled/);
    assert.strictEqual(status, 1);
  });

  it(
    'exits with code 1 when the --prepend file has more than 50,000 urls',
    { timeout: 30000, skip: isWindows },
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-'));
      const big = path.join(dir, 'big.xml');
      fs.writeFileSync(
        big,
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          '<url><loc>https://example.com/</loc></url>'.repeat(50001) +
          '</urlset>'
      );
      try {
        await assert.rejects(
          exec(
            `echo "https://example.com/new/" | node ./dist/cli.js --prepend ${big}`,
            { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
          ),
          (err: { code: number; stderr: string }) => {
            assert.strictEqual(err.code, 1);
            assert.ok(err.stderr.includes('big.xml has more than 50000 URLs'));
            assert.ok(err.stderr.includes('--index, which ignores --prepend'));
            assert.ok(!err.stderr.includes('Unhandled'));
            return true;
          }
        );
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  );

  it(
    'exits with code 1 when the --prepend file and new urls exceed 50,000 urls together',
    { timeout: 30000, skip: isWindows },
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-'));
      const big = path.join(dir, 'big.xml');
      fs.writeFileSync(
        big,
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          '<url><loc>https://example.com/</loc></url>'.repeat(49999) +
          '</urlset>'
      );
      try {
        await assert.rejects(
          exec(
            `printf "https://example.com/new-1/\\nhttps://example.com/new-2/\\n" | node ./dist/cli.js --prepend ${big}`,
            { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
          ),
          (err: { code: number; stderr: string }) => {
            assert.strictEqual(err.code, 1);
            assert.ok(
              err.stderr.includes('together have more than 50000 URLs')
            );
            assert.ok(err.stderr.includes('--index, which ignores --prepend'));
            assert.ok(!err.stderr.includes('Unhandled'));
            return true;
          }
        );
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  );

  it(
    'allows the --prepend file and new urls to total exactly 50,000 urls',
    { timeout: 30000, skip: isWindows },
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-'));
      const big = path.join(dir, 'big.xml');
      fs.writeFileSync(
        big,
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          '<url><loc>https://example.com/</loc></url>'.repeat(49999) +
          '</urlset>'
      );
      try {
        const { stdout } = await exec(
          `echo "https://example.com/new/" | node ./dist/cli.js --prepend ${big}`,
          { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
        );
        assert.strictEqual(stdout.split('<url>').length - 1, 50000);
        assert.ok(
          stdout.endsWith(
            '<url><loc>https://example.com/new/</loc></url></urlset>'
          )
        );
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  );

  describe('without --index', () => {
    const generate = (count: number, ...args: string[]) =>
      spawnSync(process.execPath, ['./dist/cli.js', ...args], {
        encoding: 'utf8',
        input: 'https://example.com/\n'.repeat(count),
        maxBuffer: 64 * 1024 * 1024,
      });

    it('exits with code 1 when the input has more than 50,000 urls', () => {
      const { status, stderr } = generate(50001);
      assert.match(stderr, /The input has more than 50000 URLs.*use --index/);
      assert.doesNotMatch(stderr, /Unhandled|--prepend/);
      assert.strictEqual(status, 1);
    });

    it('has the same limit with --gzip', () => {
      const { status, stderr } = generate(50001, '--gzip');
      assert.match(stderr, /The input has more than 50000 URLs/);
      assert.strictEqual(status, 1);
    });

    it('has the same limit for a file', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-'));
      const file = path.join(dir, 'urls.txt');
      try {
        fs.writeFileSync(file, 'https://example.com/\n'.repeat(50001));
        const { status, stderr } = generate(0, file);
        assert.match(stderr, /The input has more than 50000 URLs/);
        assert.strictEqual(status, 1);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it('writes exactly 50,000 urls', () => {
      const { status, stdout, stderr } = generate(50000);
      assert.strictEqual(stderr, '');
      assert.strictEqual(status, 0);
      assert.strictEqual(stdout.split('<url>').length - 1, 50000);
      assert.ok(stdout.endsWith('</url></urlset>'));
    });
  });

  for (const { args, code, skip = false } of [
    { args: 'no-such-file.txt', code: 1 },
    {
      args: '--index --index-base-url https://example.com/ no-such-file.txt',
      code: 1,
    },
    { args: '--parse no-such-file.txt', code: 1 },
    { args: '--validate no-such-file.txt', code: 2, skip: skipWithoutXMLLint },
  ]) {
    it(`prints one line for a missing file: ${args}`, { skip }, async () => {
      await assert.rejects(
        exec(`node ./dist/cli.js ${args}`, { encoding: 'utf8' }),
        (err: { code: number; stdout: string; stderr: string }) => {
          assert.match(err.stderr, /^ENOENT: .*no-such-file\.txt'\n$/);
          assert.strictEqual(err.stdout, '');
          assert.strictEqual(err.code, code);
          return true;
        }
      );
    });
  }

  for (const args of [
    [],
    ['--gzip'],
    ['--prepend', './tests/mocks/cli-urls.json.xml'],
    ['--index', '--index-base-url', 'https://example.com/'],
    ['--parse'],
    ['--validate'],
  ]) {
    it(`rejects a second input file: ${args.join(' ')}`.trimEnd(), () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-'));
      try {
        const { status, stdout, stderr } = spawnSync(
          process.execPath,
          [
            path.resolve('./dist/cli.js'),
            ...args.map((arg) =>
              arg.startsWith('./') ? path.resolve(arg) : arg
            ),
            path.resolve('./tests/mocks/cli-urls.txt'),
            'no-such-file.txt',
          ],
          { cwd: dir, encoding: 'utf8' }
        );
        assert.match(stderr, /one input file, but got 2: .*no-such-file\.txt/);
        assert.strictEqual(stdout, '');
        assert.strictEqual(status, 2);
        assert.deepEqual(fs.readdirSync(dir), []);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  for (const args of [
    [],
    ['--prepend', path.resolve('./tests/mocks/cli-urls.json.xml')],
    ['--index', '--index-base-url', 'https://example.com/'],
  ]) {
    it(
      `exits with code 1 on tab-separated columns ${args[0] ?? ''}`.trimEnd(),
      () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-'));
        try {
          const { status, stdout, stderr } = spawnSync(
            process.execPath,
            [path.resolve('./dist/cli.js'), ...args],
            {
              cwd: dir,
              encoding: 'utf8',
              input: 'https://example.com/a\t2026-01-02\n',
            }
          );
          assert.match(
            stderr,
            /got a tab in https:\/\/example\.com\/a\\t2026-01-02/
          );
          assert.doesNotMatch(stdout, /a2026-01-02/);
          assert.strictEqual(status, 1);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      }
    );
  }

  it('accepts line separated urls as file', async () => {
    const { stdout } = await exec(
      'node ./dist/cli.js ./tests/mocks/cli-urls.txt',
      { encoding: 'utf8' }
    );
    assert.strictEqual(stdout, txtxml);
  });

  it(
    'streams a index file and writes sitemaps',
    { timeout: 30000, skip: isWindows },
    async () => {
      const { stdout } = await exec(
        'cat ./tests/mocks/short-list.txt | node ./dist/cli.js --index --limit 250 --index-base-url https://example.com/path/',
        { encoding: 'utf8' }
      );
      assert.ok(stdout.includes('https://example.com/path/sitemap-0.xml'));
      assert.ok(stdout.includes('https://example.com/path/sitemap-1.xml'));
      assert.ok(stdout.includes('https://example.com/path/sitemap-2.xml'));
      assert.ok(stdout.includes('https://example.com/path/sitemap-3.xml'));
      assert.ok(!stdout.includes('https://example.com/path/sitemap-4.xml'));
      assert.strictEqual(
        fs.existsSync(path.resolve('./sitemap-0.xml')),
        true,
        'expected sitemap-0.xml to exist'
      );

      assert.strictEqual(
        fs.existsSync(path.resolve('./sitemap-3.xml')),
        true,
        'expected sitemap-3.xml to exist'
      );

      assert.strictEqual(
        fs.existsSync(path.resolve('./sitemap-4.xml')),
        false,
        'expected sitemap-4.xml to not exist'
      );
      fs.unlinkSync(path.resolve('./sitemap-0.xml'));
      fs.unlinkSync(path.resolve('./sitemap-1.xml'));
      fs.unlinkSync(path.resolve('./sitemap-2.xml'));
      fs.unlinkSync(path.resolve('./sitemap-3.xml'));
    }
  );

  it(
    'names gzipped index sitemaps .xml.gz and lists them in the index',
    { timeout: 30000, skip: isWindows },
    async () => {
      const cli = path.resolve('./dist/cli.js');
      const list = path.resolve('./tests/mocks/short-list.txt');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-gz-'));
      try {
        const { stdout } = await exec(
          `cat ${list} | node ${cli} --index --gzip --limit 250 --index-base-url https://example.com/path/`,
          { cwd: dir, encoding: 'buffer' }
        );
        const index = zlib.gunzipSync(stdout).toString('utf8');
        for (let i = 0; i < 4; i++) {
          assert.ok(
            index.includes(`https://example.com/path/sitemap-${i}.xml.gz`),
            `expected the index to list sitemap-${i}.xml.gz`
          );
          const file = path.join(dir, `sitemap-${i}.xml.gz`);
          assert.ok(fs.existsSync(file), `expected sitemap-${i}.xml.gz`);
          assert.ok(
            zlib
              .gunzipSync(fs.readFileSync(file))
              .toString()
              .includes('<urlset'),
            `expected sitemap-${i}.xml.gz to hold a gzipped urlset`
          );
          assert.ok(!fs.existsSync(path.join(dir, `sitemap-${i}.xml`)));
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  );

  for (const flags of ['', '--single-line-json']) {
    it(
      `gzips the same JSON that --parse prints ${flags}`.trimEnd(),
      { timeout: 30000, skip: isWindows },
      async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-gz-'));
        try {
          const urls = Array.from(
            { length: 2000 },
            (_, i) =>
              `<url><loc>https://example.com/${i}</loc><image:image><image:loc>https://example.com/i.png</image:loc><image:title>é中😀</image:title></image:image></url>`
          );
          const file = path.join(dir, 'sitemap.xml');
          fs.writeFileSync(
            file,
            `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${urls.join('')}</urlset>`
          );
          const parse = async (gzip: string): Promise<Buffer> => {
            const { stdout } = await exec(
              `node ./dist/cli.js --parse ${flags} ${gzip} ${file}`,
              { encoding: 'buffer', maxBuffer: 10 * 1024 * 1024 }
            );
            return stdout;
          };
          const plain = await parse('');
          const zipped = await parse('--gzip');
          assert.ok(plain.toString().includes('é中😀'));
          assert.ok(zlib.gunzipSync(zipped).equals(plain));
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      }
    );
  }

  it('accepts json line separated urls', async () => {
    const { stdout } = await exec(
      'node ./dist/cli.js < ./tests/mocks/cli-urls.json.txt',
      { encoding: 'utf8' }
    );
    assert.strictEqual(stdout + '\n', jsonxml);
  });

  const cli = (input: string, ...flags: string[]) =>
    execFileSync(process.execPath, ['./dist/cli.js', ...flags], {
      input,
      encoding: 'utf8',
    });

  it('prints an empty array or no lines for an empty sitemap', () => {
    const xml = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"/>';
    assert.equal(cli(xml, '--parse'), '');
    assert.equal(cli(xml, '--parse', '--single-line-json'), '[]');
  });

  it('ends every line of --parse with a newline', () => {
    const xml = cli('https://example.com/a\nhttps://example.com/b\n');
    assert.match(cli(xml, '--parse'), /^\{.*\/a"\}\n\{.*\/b"\}\n$/);
    assert.match(cli(xml, '--parse', '--single-line-json'), /^\[.*\]$/);
  });

  it('round-trips Unicode line and paragraph separators in a caption', () => {
    const caption = 'one\u2028two\u2029three';
    const xml =
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">' +
      '<url><loc>https://example.com/</loc><image:image>' +
      '<image:loc>https://example.com/img.jpg</image:loc>' +
      `<image:caption>${caption}</image:caption></image:image></url></urlset>`;
    const lines = cli(xml, '--parse');
    assert.ok(lines.includes('one\\u2028two\\u2029three'));
    assert.ok(cli(lines).includes(caption));
    const array = cli(xml, '--parse', '--single-line-json');
    assert.ok(array.includes('one\\u2028two\\u2029three'));
    assert.equal(JSON.parse(array)[0].img[0].caption, caption);
  });

  it('round-trips mixed URL and JSON lines through the default --parse output', () => {
    const xml = cli(
      'https://example.com/\r\n \t\r\n  {"url":"https://example.com/news","changefreq":"daily"}\r\n'
    );
    const lines = cli(xml, '--parse');
    const items = lines
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line));

    assert.deepEqual(
      items.map(({ url, changefreq }) => [url, changefreq]),
      [
        ['https://example.com/', undefined],
        ['https://example.com/news', 'daily'],
      ]
    );
    assert.equal(cli(lines), xml);
    assert.deepEqual(
      JSON.parse(cli(xml, '--parse', '--single-line-json')),
      items
    );
  });

  it('parses xml piped in', async () => {
    let json;
    let threw = false;
    try {
      const { stdout } = await exec(
        'node ./dist/cli.js --parse --single-line-json < ./tests/mocks/alltags.xml',
        { encoding: 'utf8' }
      );
      json = JSON.parse(stdout);
    } catch {
      threw = true;
    }
    assert.strictEqual(threw, false);
    assert.deepStrictEqual(json, normalizedSample.urls);
  });

  it('parses xml specified as a file', async () => {
    let threw = false;
    let json;
    try {
      const { stdout } = await exec(
        'node ./dist/cli.js --parse --single-line-json ./tests/mocks/alltags.xml',
        { encoding: 'utf8' }
      );
      json = JSON.parse(stdout);
    } catch {
      threw = true;
    }
    assert.strictEqual(threw, false);
    assert.deepStrictEqual(json, normalizedSample.urls);
  });

  it('exits with an error while parsing a bad xml file', async () => {
    let threw = false;
    let json;
    try {
      const { stdout } = await exec(
        'node ./dist/cli.js --parse --single-line-json ./tests/mocks/bad-tag-sitemap.xml',
        { encoding: 'utf8' }
      );
      json = JSON.parse(stdout);
    } catch {
      threw = true;
    }
    assert.strictEqual(threw, true);
    assert.strictEqual(json, undefined);
  });

  it(
    'exits quietly when the reader closes stdout early',
    { skip: isWindows },
    async () => {
      const { stderr } = await exec(
        'set -o pipefail; node ./dist/cli.js --parse ./tests/mocks/perf-data.xml | head -c 10 > /dev/null',
        { encoding: 'utf8', shell: '/bin/bash' }
      );
      assert.strictEqual(stderr, '');
    }
  );

  it(
    'reports EPIPE in --index mode, where sitemap files are left incomplete',
    { timeout: 30000, skip: isWindows },
    async () => {
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-'));
      const cli = path.resolve('./dist/cli.js');
      const urls = path.resolve('./tests/mocks/short-list.txt');
      try {
        await assert.rejects(
          exec(
            `set -o pipefail; node ${cli} --index --limit 1 --index-base-url https://example.com/ ${urls} | head -c 10 > /dev/null`,
            { encoding: 'utf8', shell: '/bin/bash', cwd }
          ),
          (err: { code: number; stderr: string }) => {
            assert.strictEqual(err.code, 1);
            assert.ok(err.stderr.includes('EPIPE'));
            return true;
          }
        );
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    }
  );

  it('reports a parse error without an unhandled error', async () => {
    await assert.rejects(
      exec('node ./dist/cli.js --parse ./tests/mocks/bad-tag-sitemap.xml', {
        encoding: 'utf8',
      }),
      (err: { code: number; stderr: string }) => {
        assert.strictEqual(err.code, 1);
        assert.ok(err.stderr.includes('unhandled tag: foo'));
        assert.ok(!err.stderr.includes('Unhandled'));
        return true;
      }
    );
  });

  it(
    'validates xml piped in',
    { timeout: 60000, skip: skipWithoutXMLLint },
    async () => {
      const { stdout } = await exec(
        'node ./dist/cli.js --validate < ./tests/mocks/cli-urls.json.xml',
        { encoding: 'utf8' }
      );
      assert.strictEqual(stdout, 'valid\n');
    }
  );

  it(
    'exits with code 1 when the xml is invalid',
    { timeout: 60000, skip: skipWithoutXMLLint },
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-'));
      const bad = path.join(dir, 'bad.xml');
      fs.writeFileSync(
        bad,
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><bogus/></urlset>'
      );
      try {
        await assert.rejects(
          exec(`node ./dist/cli.js --validate ${bad}`, {
            encoding: 'utf8',
            env: { ...process.env, XML_CATALOG_FILES: writeSchemaCatalog(dir) },
          }),
          (err: { code: number; stderr: string }) => {
            assert.strictEqual(err.code, 1, err.stderr);
            return true;
          }
        );
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  );

  it(
    'validates the index that --index writes, and rejects one without a loc',
    { timeout: 60000, skip: skipWithoutXMLLint },
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-'));
      const env = {
        ...process.env,
        XML_CATALOG_FILES: writeSchemaCatalog(dir),
      };
      const run = (args: string[], input = '') =>
        spawnSync(process.execPath, [path.resolve('./dist/cli.js'), ...args], {
          cwd: dir,
          env,
          input,
          encoding: 'utf8',
        });
      try {
        const { stdout: index } = run(
          ['--index', '--index-base-url', 'https://example.com/'],
          'https://example.com/a'
        );
        fs.writeFileSync(path.join(dir, 'index.xml'), index);
        const valid = run(['--validate', 'index.xml']);
        assert.strictEqual(valid.stdout, 'valid\n');
        assert.strictEqual(valid.status, 0);

        const withoutLoc = index.replace(/<loc>.*?<\/loc>/, '');
        const invalid = run(['--validate'], withoutLoc);
        assert.match(invalid.stdout, /Expected is \( \{.*\}loc \)/);
        assert.strictEqual(invalid.status, 1);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  );

  it(
    'exits with code 2 when a schema cannot be downloaded',
    { timeout: 60000, skip: skipWithoutXMLLint },
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-'));
      const XML_CATALOG_FILES = writeSchemaCatalog(dir, {
        [VIDEO_SCHEMA]: DOWNLOAD_FAILS,
      });
      try {
        await assert.rejects(
          exec(
            'node ./dist/cli.js --validate ./tests/mocks/cli-urls.json.xml',
            { encoding: 'utf8', env: { ...process.env, XML_CATALOG_FILES } }
          ),
          (err: { code: number; stdout: string; stderr: string }) => {
            assert.strictEqual(err.code, 2);
            assert.strictEqual(err.stdout, '');
            assert.ok(err.stderr.includes(VIDEO_SCHEMA), err.stderr);
            return true;
          }
        );
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  );

  it(
    'validates xml specified as file',
    { timeout: 60000, skip: skipWithoutXMLLint },
    async () => {
      const { stdout } = await exec(
        'node ./dist/cli.js --validate ./tests/mocks/cli-urls.json.xml',
        { encoding: 'utf8' }
      );
      assert.strictEqual(stdout, 'valid\n');
    }
  );

  it(
    'splits 45,000 URLs with 10 localized links into <= 50 MiB uncompressed gzipped sitemaps via --index --gzip',
    { timeout: 60000 },
    async () => {
      const count = 45_000;
      const locales = [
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
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-cli-size-'));
      const cli = path.resolve('./dist/cli.js');
      try {
        const child = spawn(
          process.execPath,
          [
            cli,
            '--index',
            '--gzip',
            '--index-base-url',
            'https://example.com/',
          ],
          { cwd, stdio: ['pipe', 'pipe', 'pipe'] }
        );
        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];
        child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
        child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

        const exitPromise = new Promise<number | null>(
          (resolveExit, reject) => {
            child.on('error', reject);
            child.on('close', resolveExit);
          }
        );

        for (let i = 0; i < count; i++) {
          const urlPath = `/sportsbook/sports/soccer/tournaments/category-${i}`;
          const line =
            JSON.stringify({
              url: `https://example.com/en${urlPath}`,
              changefreq: 'weekly',
              priority: 0.5,
              links: locales.map((lang) => ({
                lang,
                url: `https://example.com/${lang}${urlPath}`,
              })),
            }) + '\n';
          if (!child.stdin.write(line)) {
            await new Promise<void>((resolveDrain) =>
              child.stdin.once('drain', resolveDrain)
            );
          }
        }
        child.stdin.end();

        const code = await exitPromise;
        const stderr = Buffer.concat(stderrChunks).toString('utf8');
        assert.strictEqual(code, 0, `CLI exited with ${code}: ${stderr}`);

        const indexXml = zlib
          .gunzipSync(Buffer.concat(stdoutChunks))
          .toString('utf8');
        const files = fs
          .readdirSync(cwd)
          .filter((name) => /^sitemap-\d+\.xml\.gz$/.test(name))
          .sort();
        assert.ok(files.length > 1, `expected >1 sitemap, got ${files.length}`);

        const seen = new Uint8Array(count);
        let totalUrls = 0;

        for (const file of files) {
          assert.ok(
            indexXml.includes(`<loc>https://example.com/${file}</loc>`),
            `index missing ${file}`
          );
          const xmlBuf = zlib.gunzipSync(fs.readFileSync(path.join(cwd, file)));
          assert.ok(
            xmlBuf.length <= LIMITS.MAX_SITEMAP_BYTES,
            `${file} uncompressed is ${xmlBuf.length} bytes, exceeding ${LIMITS.MAX_SITEMAP_BYTES}`
          );
          for (const match of xmlBuf
            .toString('utf8')
            .matchAll(
              /<loc>https:\/\/example\.com\/en\/sportsbook\/sports\/soccer\/tournaments\/category-(\d+)<\/loc>/g
            )) {
            const id = Number(match[1]);
            assert.strictEqual(seen[id], 0, `duplicate URL id ${id}`);
            seen[id] = 1;
            totalUrls++;
          }
        }

        assert.strictEqual(totalUrls, count);
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    }
  );
});
