import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cli = resolve(import.meta.dirname, '../../dist/cli.js');
const site = 'https://example.com';

/** What people do with `sitemap` and other commands. */
describe('pipes', { skip: process.platform === 'win32' }, () => {
  let dir = '';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sitemap-pipes-'));
    mkdirSync(join(dir, 'bin'));
    const bin = join(dir, 'bin/sitemap');
    writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`);
    chmodSync(bin, 0o755);
    mkdirSync(join(dir, 'site/blog'), { recursive: true });
    for (const name of ['index.html', 'about.html', 'blog/hello.html']) {
      writeFileSync(join(dir, 'site', name), '');
    }
    writeFileSync(
      join(dir, 'pages.txt'),
      [
        `${site}/\t2026-12-20`,
        `${site}/about\t2025-03-01`,
        `${site}/blog/hello\t2026-12-24`,
        `${site}/draft/x\t2026-12-26`,
        '',
      ].join('\n')
    );
    shell('sitemap write pages.txt -o sitemap.xml');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  function shell(command: string): [number | null, string, string] {
    const { status, stdout, stderr } = spawnSync(
      'bash',
      ['-o', 'pipefail', '-c', command],
      {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}` },
      }
    );
    return [status, stdout, stderr];
  }
  const locs = (name = 'sitemap.xml'): string[] =>
    [
      ...readFileSync(join(dir, name), 'utf8').matchAll(/<loc>(.*?)<\/loc>/g),
    ].map(([, loc]) => loc.slice(site.length));

  it('makes a sitemap of the files in a folder', () => {
    const [status] = shell(
      `cd site; find . -name '*.html' | sitemap write -H ${site} > ../new.xml`
    );
    assert.strictEqual(status, 0);
    assert.deepStrictEqual(locs('new.xml').sort(), [
      '/about.html',
      '/blog/hello.html',
      '/index.html',
    ]);
  });

  it('answers questions with other commands', () => {
    writeFileSync(
      join(dir, 'db.txt'),
      ['/', '/about', '/blog/hello', '/blog/new']
        .map((path) => `${site}${path}\n`)
        .join('')
    );
    for (const [command, want] of [
      ['sitemap read -f url sitemap.xml | grep -c /blog/', '1\n'],
      ["grep -c '^<url><loc>.*</url>$' sitemap.xml", '4\n'],
      ['sitemap read sitemap.xml | wc -l | tr -d " "', '4\n'],
      [
        'sitemap read sitemap.xml | while read -r line; do echo x; done',
        'x\nx\nx\nx\n',
      ],
      [
        'sitemap read -f url sitemap.xml | LC_ALL=C sort | LC_ALL=C comm -13 - db.txt',
        `${site}/blog/new\n`,
      ],
      [
        `sitemap read -f url,lastmod sitemap.xml | awk -F'\\t' '$2 < "2026"'`,
        `${site}/about\t2025-03-01\n`,
      ],
      [
        'gzip -k sitemap.xml; cat sitemap.xml.gz sitemap.xml.gz | sitemap read | wc -l | tr -d " "',
        '8\n',
      ],
      [
        `seq 1 40000 | sed 's|^|${site}/|' | sitemap write | sitemap read -f url | head -1`,
        `${site}/1\n`,
      ],
    ]) {
      assert.deepStrictEqual(shell(command), [0, want, ''], command);
    }
  });

  it('adds and removes pages in place', () => {
    assert.deepStrictEqual(
      shell(
        `echo ${site}/new | sitemap write sitemap.xml - -o sitemap.xml && sitemap read sitemap.xml | grep -vF /draft/ | sitemap write -o sitemap.xml`
      ),
      [0, '', '']
    );
    assert.deepStrictEqual(locs(), ['/', '/about', '/blog/hello', '/new']);
    assert.match(readFileSync(join(dir, 'sitemap.xml'), 'utf8'), /2026-12-24/);
  });

  it('keeps the sitemap when a command before `write` fails', () => {
    const before = readFileSync(join(dir, 'sitemap.xml'), 'utf8');
    for (const command of [
      'sitemap read nope.xml | grep -v x | sitemap write -o sitemap.xml',
      'head -c 200 sitemap.xml > cut.xml; sitemap read cut.xml | sitemap write -o sitemap.xml',
      'sitemap read sitemap.xml | grep nothing | sitemap write -o sitemap.xml',
    ]) {
      const [status] = shell(command);
      assert.notStrictEqual(status, 0, command);
      assert.strictEqual(
        readFileSync(join(dir, 'sitemap.xml'), 'utf8'),
        before,
        command
      );
    }
  });

  it('keeps its exit status if the next command stops reading', () => {
    shell(
      `seq 1 20000 | sed 's|^|${site}/|' > long.txt; seq 1 20000 > bad.txt`
    );
    for (const [command, want] of [
      ['sitemap diff pages.txt long.txt', 1],
      ['sitemap check bad.txt', 1],
      ['sitemap read long.txt', 0],
    ] as const) {
      const [status, out] = shell(`${command} | head -1`);
      assert.deepStrictEqual(
        [status, out.split('\n').length],
        [want, 2],
        command
      );
    }
  });

  it('writes to standard output by its path', () => {
    for (const path of ['/dev/stdout', '/dev/fd/1', '-']) {
      assert.deepStrictEqual(
        shell(
          `echo before > out; echo ${site}/a | sitemap write -o ${path} >> out && head -1 out && sitemap read -f url <(tail -n +2 out)`
        ),
        [0, `before\n${site}/a\n`, ''],
        path
      );
    }
  });

  it('splits a long list', () => {
    const [status, out] = shell(
      `seq 1 100000 | sed 's|^|/book/|' | sitemap split -H ${site} -o public | xargs ls`
    );
    assert.strictEqual(status, 0);
    assert.strictEqual(out.trimEnd().split('\n').length, 4);
    assert.strictEqual(readdirSync(join(dir, 'public')).length, 4);
    assert.strictEqual(locs('public/sitemap.xml').length, 3);
  });
});
