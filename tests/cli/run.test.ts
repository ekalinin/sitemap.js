import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createGzip, gunzipSync, gzipSync } from 'node:zlib';

const cli = resolve(import.meta.dirname, '../../dist/cli.js');
const isWindows = process.platform === 'win32';
const site = 'https://example.com';
const HEAD =
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n';
/** One page on each line, from line 3. */
const xml = (...urls: string[]): string =>
  `${HEAD}${urls.map((url) => `<url><loc>${url}</loc></url>\n`).join('')}</urlset>\n`;
const index = (...urls: string[]): string =>
  `<?xml version="1.0"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `<sitemap><loc>${url}</loc></sitemap>\n`).join('')}</sitemapindex>\n`;
const locs = (text: string): string[] =>
  [...text.matchAll(/<loc>(.*?)<\/loc>/g)].map(([, loc]) => loc);

interface Result {
  status: number | null;
  out: string;
  err: string;
}

describe('commands', () => {
  let dir = '';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sitemap-cli-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const put = (name: string, content: string | Buffer): string => {
    writeFileSync(join(dir, name), content);
    return name;
  };
  const get = (name: string): string => readFileSync(join(dir, name), 'utf8');
  const run = (args: string[], input: string | Buffer = ''): Result => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [cli, ...args],
      { cwd: dir, input, encoding: 'utf8', timeout: 60_000 }
    );
    return { status, out: stdout, err: stderr };
  };

  describe('write', () => {
    it('makes a sitemap of a list, from files and standard input', () => {
      put('a.txt', `${site}/a\r\n\r\n${site}/b\t2026-01-02\n`);
      put('b.jsonl', `{"url":"${site}/c","changefreq":"daily"}`);
      const { status, out, err } = run(
        ['write', 'a.txt', '-', 'b.jsonl'],
        `${site}/stdin\n`
      );
      assert.deepStrictEqual([status, err], [0, '']);
      assert.deepStrictEqual(
        locs(out),
        ['a', 'b', 'stdin', 'c'].map((path) => `${site}/${path}`)
      );
      assert.match(out, /<lastmod>2026-01-02<\/lastmod>/);
      assert.match(out, /<changefreq>daily<\/changefreq>/);
      assert.match(
        out,
        /^<\?xml .*\?>\n<urlset .*>\n(?:<url>.*<\/url>\n){4}<\/urlset>\n$/
      );
      assert.deepStrictEqual(run(['write'], out).out, out);
    });

    it('adds a page to a sitemap in place', () => {
      put('s.xml', xml(`${site}/a`));
      const { status, out } = run(
        ['write', '-H', site, 's.xml', '-', '-o', 's.xml'],
        '/new\n./also\n'
      );
      assert.deepStrictEqual([status, out], [0, '']);
      assert.deepStrictEqual(locs(get('s.xml')), [
        `${site}/a`,
        `${site}/new`,
        `${site}/also`,
      ]);
      assert.deepStrictEqual(readdirSync(dir), ['s.xml']);
    });

    it('reports every problem, and writes nothing', () => {
      put('s.xml', 'before');
      put(
        'w',
        `/a\n${site}/b\nnope\n{bad\n${site}/b\n${site}/c\tsoon\n${site}/d\t2026-01-02\tx\n`
      );
      const { status, out, err } = run(['write', 'w', '-o', 's.xml']);
      assert.deepStrictEqual([status, out], [1, '']);
      const lines = err.trimEnd().split('\n');
      assert.deepStrictEqual(
        lines.map((line) => line.split(' ')[0]),
        ['w:1:', 'w:3:', 'w:4:', 'note:', 'note:', 'note:', 'sitemap:']
      );
      assert.match(lines[0], /"\/a" must be a full URL.*Add --hostname/);
      assert.doesNotMatch(lines[1], /--hostname/);
      assert.match(
        lines[3],
        /w:5: https:\/\/example\.com\/b is already at w:2, so this one is left out/
      );
      assert.match(lines[6], /because of 3 problems.*--skip-invalid/);
      assert.strictEqual(get('s.xml'), 'before');
    });

    it('leaves out a bad value and a repeated page, and says so', () => {
      const bad = `{"url":"${site}/a","priority":7,"changefreq":"daily"}\n`;
      put('u', `${bad}${site}/b\tsoon\n${site}/a\n`);
      const notes = [
        `note: u:1: ${site}/a: priority must be`,
        `note: u:2: ${site}/b: lastmod `,
        `note: u:3: ${site}/a is already at u:1, so this one is left out`,
      ];
      const commands = [
        ['write', 'u', '-o', 'out/sitemap.xml'],
        ['split', 'u', '-H', site, '-o', 'out'],
      ];
      for (const args of commands) {
        const { status, err } = run(args);
        assert.strictEqual(status, 0, args[0]);
        const lines = err.trimEnd().split('\n');
        assert.strictEqual(lines.length, notes.length, err);
        for (const [i, note] of notes.entries()) {
          assert.ok(lines[i].startsWith(note), lines[i]);
          assert.match(lines[i], /, so (?:it|this one) is left out$/);
        }
        const made = get('out/sitemap.xml');
        assert.deepStrictEqual(locs(made), [`${site}/a`, `${site}/b`]);
        assert.match(made, /<changefreq>daily/);
        assert.doesNotMatch(made, /priority|lastmod/);
        rmSync(join(dir, 'out'), { recursive: true });
      }
    });

    it('can add the same page again', () => {
      const add = (): Result =>
        run(['write', 's.xml', '-', '-o', 's.xml'], `${site}/new\n`);
      put('s.xml', xml(`${site}/a`));
      assert.strictEqual(add().status, 0);
      const once = get('s.xml');
      const again = add();
      assert.strictEqual(again.status, 0);
      assert.match(again.err, /^note: -:1: .*\/new is already at s\.xml:4/);
      assert.strictEqual(get('s.xml'), once);
    });

    it('goes on with --skip-invalid, also after broken JSON', () => {
      const { status, err } = run(
        ['write', '--skip-invalid', '-o', 's.xml'],
        `{bad\n${site}/a\nnope\n${site}/a\n${site}/b\n`
      );
      assert.strictEqual(status, 1);
      assert.strictEqual(err.trimEnd().split('\n').length, 3);
      assert.deepStrictEqual(locs(get('s.xml')), [`${site}/a`, `${site}/b`]);
    });

    it('refuses to make a sitemap without pages', () => {
      put('s.xml', 'before');
      for (const input of ['', '\n \n', xml(), 'nope\n', '{bad\n']) {
        for (const options of [[], ['--skip-invalid']]) {
          const { status, out, err } = run(
            ['write', '-o', 's.xml', ...options],
            input
          );
          assert.deepStrictEqual([status, out], [1, ''], input);
          assert.match(err, /othing was written/);
        }
      }
      assert.strictEqual(get('s.xml'), 'before');
    });

    it('refuses an index, and the lines that `read` prints for one', () => {
      put('i.xml', index(`${site}/1.xml`));
      const { out } = run(['read', 'i.xml']);
      assert.strictEqual(out, `{"sitemap":"${site}/1.xml"}\n`);
      for (const [args, input] of [
        [['write', 'i.xml'], ''],
        [['write'], out],
      ] as const) {
        const result = run([...args], input);
        assert.deepStrictEqual([result.status, result.out], [1, '']);
        assert.match(result.err, /:\d: This is an index/);
      }
    });

    it('names split when one sitemap is too small', () => {
      const lines = Array.from({ length: 50_001 }, (_, i) => `${site}/${i}\n`);
      const { status, out, err } = run(['write'], lines.join(''));
      assert.deepStrictEqual([status, out], [1, '']);
      assert.match(err, /holds 50000 entries at most.*sitemap split/);
    });

    it('compresses if it is told to, or if the name says so', () => {
      put('u', `${site}/a\n`);
      run(['write', 'u', '-o', 'a.xml.gz']);
      run(['write', 'u', '-o', 'b.xml', '--gzip']);
      const { out } = run(['write', 'u']);
      for (const name of ['a.xml.gz', 'b.xml']) {
        const content = gunzipSync(readFileSync(join(dir, name)));
        assert.strictEqual(String(content), out);
      }
      assert.strictEqual(run(['read', 'a.xml.gz']).status, 0);
    });

    it('leaves a file alone that would stay the same', () => {
      put('u', `${site}/a\n`);
      run(['write', 'u', '-o', 'new/s.xml']);
      const path = join(dir, 'new/s.xml');
      const before = statSync(path, { bigint: true });
      run(['write', 'u', '-o', 'new/s.xml']);
      const after = statSync(path, { bigint: true });
      assert.deepStrictEqual(
        [after.ino, after.mtimeNs],
        [before.ino, before.mtimeNs]
      );
    });

    it(
      'keeps the mode of the file, and what a link points to',
      { skip: isWindows },
      () => {
        put('real.xml', 'before');
        chmodSync(join(dir, 'real.xml'), 0o640);
        symlinkSync('real.xml', join(dir, 'link.xml'));
        run(['write', '-o', 'link.xml'], `${site}/a\n`);
        assert.deepStrictEqual(locs(get('real.xml')), [`${site}/a`]);
        assert.strictEqual(statSync(join(dir, 'real.xml')).mode & 0o777, 0o640);
        const { out } = run(['write', '-o', '/dev/stdout'], `${site}/a\n`);
        assert.deepStrictEqual(locs(out), [`${site}/a`]);
      }
    );

    it('takes - as standard output', () => {
      const { out } = run(['write', '-o', '-'], `${site}/a\n`);
      assert.deepStrictEqual(locs(out), [`${site}/a`]);
      assert.deepStrictEqual(readdirSync(dir), []);
    });

    it('says what it can not keep, once', () => {
      const image = `<image:image><image:loc>${site}/i.png</image:loc><image:caption>c</image:caption></image:image>`;
      put(
        's.xml',
        `${HEAD}${[1, 2, 3].map((i) => `<url><loc>${site}/${i}</loc>${image}${image}</url>\n`).join('')}</urlset>`
      );
      const { status, err, out } = run(['write', 's.xml']);
      assert.strictEqual(status, 0);
      assert.strictEqual(locs(out).length, 3);
      assert.match(err, /^note: .*caption.*s\.xml:3\n$/);
    });
  });

  describe('read', () => {
    it('prints a line for each page, without empty lists', () => {
      put(
        's.xml',
        `${HEAD}<url><loc>${site}/a</loc><lastmod>2026-01-02</lastmod></url><url><loc>${site}/b</loc><image:image><image:loc>${site}/i.png</image:loc></image:image></url></urlset>`
      );
      const { status, out, err } = run(['read', 's.xml']);
      assert.deepStrictEqual([status, err], [0, '']);
      assert.deepStrictEqual(
        out
          .trimEnd()
          .split('\n')
          .map((line) => JSON.parse(line)),
        [
          { url: `${site}/a`, lastmod: '2026-01-02' },
          { url: `${site}/b`, img: [{ url: `${site}/i.png` }] },
        ]
      );

      assert.strictEqual(
        run(['read', '-f', 'url,lastmod,img', 's.xml']).out,
        `${site}/a\t2026-01-02\t\n${site}/b\t\t[{"url":"${site}/i.png"}]\n`
      );
    });

    it('keeps one line for each page, whatever a value has', () => {
      const { out } = run(
        ['read', '-f', 'url,changefreq'],
        '{"url":"a","changefreq":"x\\ty\\nz"}\n{"url":null}\n'
      );
      assert.strictEqual(out, 'a\tx y z\n\t\n');
    });

    it('does not take a quoted declaration for the next document', () => {
      const quotes = [
        '<!-- <?xml version="1.0"?> <![CDATA[ -->',
        '<!--a--><!-- it\'s <?xml version="1.0"?> -->',
        '<![CDATA[<?xml version="1.0"?> <!-- ]]>',
        '<?note <!-- <?xml version="1.0"?>',
      ];
      const page = (quote: string): string =>
        `<url>${quote}<loc>${site}/a</loc></url>\n`;
      const first = `<!-- <?xml version="1.0"?> -->${HEAD.slice(HEAD.indexOf('<urlset'))}</urlset>\n`;
      const files = quotes.map((quote, i) =>
        put(`${i}.xml`, `${HEAD}${page(quote)}</urlset>\n${xml(`${site}/b`)}`)
      );
      // Puts each part of the marks at the end of what the command reads at once
      const pieces = 65_536;
      for (let i = 0; i < 60; i++) {
        const before = `${HEAD}<!--`;
        const pad = 'x'.repeat(pieces - before.length - 3 - i);
        const text = `${before}${pad}-->${page(quotes[0])}${page(quotes[2])}</urlset>\n`;
        files.push(put(`long${i}.xml`, text + xml(`${site}/b`)));
      }
      const { status, out, err } = run([
        'read',
        '-f',
        'url',
        ...files,
        put('first.xml', first),
      ]);
      assert.deepStrictEqual([status, err], [0, '']);
      const lines = out.trimEnd().split('\n');
      const count = (path: string): number =>
        lines.filter((line) => line === site + path).length;
      assert.deepStrictEqual(
        [lines.length, count('/a'), count('/b')],
        [quotes.length * 2 + 60 * 3, quotes.length + 60 * 2, quotes.length + 60]
      );
    });

    it('takes gzip, and documents that follow each other', () => {
      const style = '<?xml-stylesheet type="text/xsl" href="/a.xsl"?>';
      const one = xml(`${site}/a`).replace('?>\n', `?>${style}\n`);
      const two = xml(`${site}/b`, `${site}/c`);
      const urls = ['a', 'b', 'c'].map((path) => `${site}/${path}\n`).join('');
      for (const input of [
        one + two,
        `\uFEFF${one}${two}`,
        gzipSync(one + two),
        Buffer.concat([gzipSync(one), gzipSync(two)]),
      ]) {
        const { status, out, err } = run(['read', '-f', 'url'], input);
        assert.deepStrictEqual([status, out, err], [0, urls, '']);
      }
    });

    it('finds the next document wherever a chunk ends', async () => {
      const text = xml(`${site}/a`) + xml(`${site}/b`);
      const second = text.lastIndexOf('<?xml');
      for (const cut of [
        2,
        5,
        second - 1,
        second + 1,
        second + 4,
        second + 5,
      ]) {
        const child = spawn(process.execPath, [cli, 'read', '-f', 'url']);
        let out = '';
        child.stdout.on('data', (data) => (out += data));
        child.stdin.write(text.slice(0, cut));
        setTimeout(() => child.stdin.end(text.slice(cut)), 150);
        await once(child, 'close');
        assert.strictEqual(out, `${site}/a\n${site}/b\n`, String(cut));
      }
    });

    it('prints nothing if it fails, so that `write` gets an empty list', () => {
      const many = Array.from({ length: 5000 }, (_, i) => `${site}/${i}`);
      put('cut.xml', xml(...many).slice(0, -30));
      put('page.html', '<!doctype html><html><body>Down</body></html>');
      put('list', `${site}/a\n{bad\n`);
      put('cut.gz', gzipSync(xml(...many)).subarray(0, 9000));
      for (const [name, message] of [
        ['cut.xml', /cut\.xml:500\d: Can't read the XML/],
        ['page.html', /page\.html/],
        ['cut.gz', /^sitemap: cut\.gz: Can't read the gzip data\n$/],
        ['list', /list:2: .*\n.*Nothing was printed/],
      ] as const) {
        const { status, out, err } = run(['read', name]);
        assert.deepStrictEqual([status, out], [1, ''], name);
        assert.match(err, message);
      }
    });

    it('goes on after a bad page of a sitemap, and exits with 1', () => {
      put(
        's.xml',
        `${HEAD}<url></url>\n<url><loc>${site}/a</loc></url></urlset>`
      );
      const { status, out, err } = run(['read', '-f', 'url', 's.xml']);
      assert.deepStrictEqual([status, out], [1, `${site}/a\n`]);
      assert.match(err, /^s\.xml:3: /);
    });

    it('stops quietly when nobody reads on', async () => {
      const urls = Array.from({ length: 40_000 }, (_, i) => `${site}/${i}`);
      put('s.xml', xml(...urls));
      const child = spawn(process.execPath, [cli, 'read', 's.xml'], {
        cwd: dir,
      });
      let err = '';
      child.stderr.on('data', (data) => (err += data));
      await once(child.stdout, 'data');
      child.stdout.destroy();
      const [status] = await once(child, 'close');
      assert.deepStrictEqual([status, err], [0, '']);
    });
  });

  describe('check', () => {
    it('lists the problems of lists and sitemaps with their lines', () => {
      put('w', `example.com/a\n\n${site}/b\t2026-01-02\tx\n/a\n`);
      put(
        's.xml',
        `${HEAD}<url></url>\n<url><loc>/a</loc></url>\n<url><loc>${site}/c</loc><lastmod>soon</lastmod></url>\n<url><loc>${site}/a</loc></url></urlset>`
      );
      const { status, out, err } = run(['check', '-H', site, 'w', 's.xml']);
      assert.strictEqual(status, 1);
      assert.deepStrictEqual(
        out
          .trimEnd()
          .split('\n')
          .map((line) => line.split(' ')[0]),
        ['w:1:', 'w:3:', 's.xml:3:', 's.xml:4:', 's.xml:5:', 's.xml:6:']
      );
      assert.match(out, /s\.xml:4: "\/a" must be a full URL/);
      assert.match(out, /s\.xml:6: .*\/a is already at w:4/);
      assert.strictEqual(err, '6 pages, 6 problems\n');
    });

    it('allows paths in a list, but not in a sitemap or an index', () => {
      put('w', '/a\n{"url":"/b","img":["/b.png"]}\n');
      put(
        's.xml',
        `${HEAD}<url><loc>/a</loc></url>\n<url><loc>${site}/b</loc><image:image xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"><image:loc>/b.png</image:loc></image:image></url></urlset>`
      );
      put('i.xml', index('/1.xml'));
      assert.strictEqual(run(['check', '-H', site, 'w']).status, 0);
      for (const options of [[], ['-H', site]]) {
        const { status, out, err } = run([
          'check',
          ...options,
          's.xml',
          'i.xml',
        ]);
        assert.strictEqual(status, 1);
        assert.match(out, /^s\.xml:3: "\/a" must be a full URL/m);
        assert.match(out, /^s\.xml:4: .*\/b: img\[0\] has no usable url/m);
        assert.match(out, /^i\.xml:\d+: "\/1\.xml" must be a full URL/m);
        // It wouldn't help
        assert.doesNotMatch(out, /--hostname/);
        assert.strictEqual(
          err,
          '1 sitemap in an index and 2 pages, 3 problems\n'
        );
      }
      assert.match(run(['check', 'w']).out, /^w:1: .*Add --hostname/);
    });

    it('marks lines on GitHub, and lets no text add a command', () => {
      const { status, out } = run(
        ['check', '--format', 'github', 'a,b:c%.txt'],
        ''
      );
      assert.deepStrictEqual([status, out], [2, '']);
      put('a,b%.txt', `${site}/a\n{"url":"x\\n::set-env::%0A"}\n`);
      const marked = run(['check', '--format', 'github', 'a,b%.txt']);
      assert.strictEqual(marked.status, 1);
      assert.match(
        marked.out,
        /^::error file=a%2Cb%25\.txt,line=2::"x\\n::set-env::%250A" [^\n]+\n$/
      );
      put('s.xml', `${HEAD}<url></url>\n<url><loc>nope</loc></url></urlset>`);
      assert.deepStrictEqual(
        run(['check', '--format', 'github', 's.xml'])
          .out.match(/line=\d+/g)
          ?.join(),
        'line=3,line=4'
      );
    });

    it('is quiet about a good one, and checks an index', () => {
      put('i.xml', index(`${site}/1.xml`, `${site}/2.xml`));
      for (const [name, content, summary] of [
        ['u', `${site}/a\n`, '1 page, 0 problems\n'],
        ['s.xml', xml(`${site}/a`, `${site}/b`), '2 pages, 0 problems\n'],
        [
          'i.xml',
          index(`${site}/1.xml`, `${site}/2.xml`),
          '2 sitemaps in an index, 0 problems\n',
        ],
      ] as const) {
        put(name, content);
        const { status, out, err } = run(['check', name]);
        assert.deepStrictEqual([status, out, err], [0, '', summary]);
      }
      const { status, out } = run(
        ['check'],
        index(`${site}/1.xml`, `${site}/1.xml`, 'nope')
      );
      assert.strictEqual(status, 1);
      assert.match(out, /^-:4: .*already at -:3\n-:5: "nope"/);
    });

    it('counts lines through documents that follow each other', () => {
      const good = xml(`${site}/a`);
      const lines = good.split('\n').length - 1;
      const { out } = run(
        ['check'],
        good + good.replace('/a', '/b') + xml('nope')
      );
      assert.match(out, new RegExp(`^-:${2 * lines + 3}: "nope"`));
      const cut = run(['check'], `${good}<?xml version="1.0"?>\n<urlset\n`);
      assert.match(cut.out, /^-:\d+: /);
    });

    it('goes on to the next file after one that it can not parse', () => {
      put('a.xml', '<urlset');
      put('b', 'nope\n');
      const { status, out } = run(['check', 'a.xml', 'b']);
      assert.strictEqual(status, 1);
      assert.match(out, /^a\.xml.*\nb:1: /);
    });

    it('knows what one file can hold', () => {
      const urls = Array.from({ length: 50_002 }, (_, i) => `${site}/${i}`);
      put('s.xml', xml(...urls));
      const { status, out } = run(['check', 's.xml']);
      assert.strictEqual(status, 1);
      assert.match(
        out,
        /^s\.xml:50003: entry is past the 50000 that one file can hold\n$/
      );
      // A list may be the input of split
      put('u', `${urls.join('\n')}\n`);
      assert.strictEqual(run(['check', 'u']).status, 0);

      put('long.xml', `${xml(`${site}/a`)}${'\n'.repeat(52_428_800)}`);
      assert.match(run(['check', 'long.xml']).out, /longer than 52428800/);
    });

    it('fails if there is nothing to check', () => {
      for (const input of ['', xml()]) {
        const { status, err } = run(['check'], input);
        assert.strictEqual(status, 1);
        assert.match(err, /nothing to check/);
      }
    });
  });

  describe('diff', () => {
    it('compares pages, not text', () => {
      put('u', `${site}/a\n${site}/b\t2026-01-02 10:00:00Z\n${site}/c\n`);
      run(['write', 'u', '-o', 's.xml']);
      const same = run(['diff', 'u', 's.xml']);
      assert.deepStrictEqual(same, { status: 0, out: '', err: '' });

      const { status, out } = run(
        ['diff', 's.xml', '-'],
        `${site}/d\n${site}/b\t2026-01-03\n${site}/a\n`
      );
      assert.strictEqual(status, 1);
      assert.strictEqual(out, `- ${site}/c\n+ ${site}/d\n~ ${site}/b\n`);
    });

    it('notes what it does not compare', () => {
      put('u', `{"url":"${site}/a","priority":7}\n`);
      const { status, out, err } = run(['diff', 'u', '-'], `${site}/a\n`);
      assert.deepStrictEqual([status, out], [0, '']);
      assert.match(err, /^note: u:1: .*\/a: priority must be .*left out\n$/);
      put(
        's.xml',
        xml(`${site}/a`).replace('</url>', '<priority>7</priority></url>')
      );
      const read = run(['diff', '-', 's.xml'], `${site}/a\n`);
      assert.strictEqual(read.status, 0);
      assert.match(read.err, /^note: s\.xml:3: .*priority .*left out\n$/);
    });

    it('exits with 2 for anything that it can not compare', () => {
      put('u', `${site}/a\n`);
      put('i.xml', index(`${site}/1.xml`));
      put('bad', '{bad\n');
      put('cut.xml', '<urlset');
      for (const name of ['nope', 'i.xml', 'bad', 'cut.xml']) {
        const { status, out, err } = run(['diff', 'u', name]);
        assert.deepStrictEqual([status, out], [2, ''], name);
        assert.match(err, new RegExp(`^sitemap: ${name}:`));
      }
    });
  });

  describe('split', () => {
    it('writes a set, and prints the files', () => {
      put('u', '/a\n/b\n/c\n');
      const { status, out, err } = run([
        'split',
        'u',
        '-H',
        site,
        '-o',
        'public',
        '--limit',
        '2',
      ]);
      assert.deepStrictEqual([status, err], [0, '']);
      const files = ['sitemap-0.xml', 'sitemap-1.xml', 'sitemap.xml'];
      assert.strictEqual(
        out,
        files.map((name) => `${join('public', name)}\n`).join('')
      );
      assert.deepStrictEqual(readdirSync(join(dir, 'public')).sort(), files);
      assert.deepStrictEqual(locs(get('public/sitemap.xml')), [
        `${site}/sitemap-0.xml`,
        `${site}/sitemap-1.xml`,
      ]);
    });

    it('says the step that is left', () => {
      const split = (...args: string[]): string =>
        run(['split', '-H', site, '-o', 'p', ...args], '/a\n').err;
      assert.strictEqual(split(), '');
      assert.strictEqual(
        split('--base', 'https://cdn.example.com/s'),
        `To finish, add this line to ${site}/robots.txt: Sitemap: https://cdn.example.com/s/sitemap.xml\n`
      );

      assert.strictEqual(
        split('--base', '/maps/', '--gzip'),
        `These sitemaps cover only pages under ${site}/maps/. For the rest of the site, submit ${site}/maps/sitemap.xml.gz in Search Console\n`
      );
    });

    it('writes nothing if there is a problem', () => {
      mkdirSync(join(dir, 'p'));
      put('p/sitemap.xml', 'before');
      for (const input of ['/a\n/b\nnope\n', '']) {
        const { status, out, err } = run(
          ['split', '-H', site, '-o', 'p', '--limit', '1'],
          input
        );
        assert.deepStrictEqual([status, out], [1, '']);
        assert.match(err, /othing was written/);
        assert.doesNotMatch(err, /--skip-invalid/);
      }
      assert.deepStrictEqual(readdirSync(join(dir, 'p')), ['sitemap.xml']);
      assert.strictEqual(get('p/sitemap.xml'), 'before');
    });
  });

  describe('exit status 2', () => {
    it('means that it could not run', () => {
      put('u', `${site}/a\n`);
      mkdirSync(join(dir, 'folder'));
      for (const [args, message] of [
        [['write', 'nope.txt'], /^sitemap: nope\.txt: No such file or dir/],
        [['write', 'u', 'nope.txt'], /nope\.txt/],
        [['read', 'folder'], /^sitemap: folder: /],
        [['write', 'u', '-o', 'folder'], /^sitemap: folder: Is a directory/],
        [['write', 'u', '-o', 'u/s.xml'], /^sitemap: u\/s\.xml: /],
        [['write', '-H', 'example.com', 'u'], /^sitemap: --hostname must/],
        [['check', '-H', 'example.com', 'u'], /^sitemap: --hostname must/],
        [['split', 'u', '-H', site, '-o', 'p', '--base', 'x'], /--base must/],
        [['read', '--nope'], /Unknown option.*\nTry 'sitemap read --help'/],
      ] as [string[], RegExp][]) {
        const { status, out, err } = run(args);
        assert.deepStrictEqual([status, out], [2, ''], args.join(' '));
        assert.match(err, message);
        assert.doesNotMatch(err, /\n {4}at /);
      }
    });

    it('comes at once, though the pipe stays open', async () => {
      const child = spawn(process.execPath, [cli, 'write', '-', 'nope'], {
        cwd: dir,
      });
      const bad = spawn(process.execPath, [cli, 'write', 'nope', '-'], {
        cwd: dir,
      });
      bad.stdin.write(`${site}/a\n`);
      const [status] = await once(bad, 'close');
      assert.strictEqual(status, 2);
      child.stdin.end(`${site}/a\n`);
      assert.deepStrictEqual((await once(child, 'close'))[0], 2);
    });
  });

  describe('web addresses', () => {
    let server: Server;
    let web = '';
    beforeEach(async () => {
      server = createServer(({ url = '' }, res) => {
        if (url === '/sitemap.xml') {
          res.end(index(`${web}/1.xml.gz`, `${web}/2.xml`));
        } else if (url === '/broken.xml') {
          res.end(index(`${web}/2.xml`, `${web}/gone.xml`));
        } else if (url === '/file.xml') {
          res.end(index('file:///etc/hosts'));
        } else if (url === '/1.xml.gz') res.end(gzipSync(xml(`${web}/a`)));
        else if (url === '/2.xml') res.end(xml(`${web}/b`));
        else if (url === '/stalls.xml.gz') {
          const gzip = createGzip();
          gzip.pipe(res);
          gzip.write('<html><body>Down</body></html>');
          gzip.flush();
        } else {
          res.statusCode = 404;
          res.end();
        }
      }).listen(0, '127.0.0.1');
      await once(server, 'listening');
      web = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterEach(() => {
      server.close();
      server.closeAllConnections();
    });
    /** Not spawnSync(), because the server runs in this process. */
    async function runWeb(...args: string[]): Promise<Result> {
      const child = spawn(process.execPath, [cli, ...args], { cwd: dir });
      child.stdin.end();
      let out = '';
      let err = '';
      child.stdout.on('data', (data) => (out += data));
      child.stderr.on('data', (data) => (err += data));
      const [status] = await once(child, 'close');
      return { status, out, err };
    }

    it('follows an index, and prints nothing if a sitemap is missing', async () => {
      assert.deepStrictEqual(
        await runWeb('read', '-f', 'url', `${web}/sitemap.xml`),
        { status: 0, out: `${web}/a\n${web}/b\n`, err: '' }
      );
      const broken = await runWeb('read', `${web}/broken.xml`);
      assert.deepStrictEqual([broken.status, broken.out], [2, '']);
      assert.match(broken.err, /gone\.xml: 404 Not Found/);
      const file = await runWeb('read', `${web}/file.xml`);
      assert.deepStrictEqual([file.status, file.out], [1, '']);
      assert.match(file.err, /isn't a web address/);
    });

    it(
      'exits after an error, also if the server stalls',
      { timeout: 10_000 },
      async () => {
        const { status, err } = await runWeb('read', `${web}/stalls.xml.gz`);
        assert.strictEqual(status, 1);
        assert.match(err, /stalls\.xml\.gz: This is not a sitemap/);
      }
    );

    it('exits with 2 if nobody answers', async () => {
      const { status, err } = await runWeb('read', 'http://127.0.0.1:9/s.xml');
      assert.strictEqual(status, 2);
      assert.match(err, /^sitemap: http:\/\/127\.0\.0\.1:9\/s\.xml: \S/);
      assert.doesNotMatch(err, /\n {4}at /);
    });
  });

  it('leaves every other command line to v10', () => {
    put('urls.txt', `${site}/a\n`);
    const old = run(['urls.txt']);
    assert.strictEqual(old.status, 0);
    assert.strictEqual(run([], `${site}/a\n`).out, old.out);
    put('read', `${site}/a\n`);
    assert.strictEqual(run(['./read']).out, old.out);
    assert.strictEqual(old.err, '');
  });

  it('prints the help of all commands', () => {
    for (const args of [['--help'], ['-h'], ['--parse', '--help']]) {
      const { status, out, err } = run(args);
      assert.deepStrictEqual({ status, err }, { status: 0, err: '' });
      assert.match(out, /^Usage: sitemap <command>/);
    }
  });

  it('refuses a bad flag and prints the version as v10 does, also with --help', () => {
    for (const bad of [['--bogus', '--help'], ['--help=1'], ['--limit']]) {
      const { status, out, err } = run(bad);
      assert.deepStrictEqual({ status, out }, { status: 2, out: '' });
      assert.doesNotMatch(err, /^note: /m);
    }
    assert.match(run(['--version', '--help']).out, /^\d+\.\d+\.\d+\S*\n$/);
  });

  it('names the new command for each v10 flag, once and on standard error', () => {
    put('old.xml', xml(`${site}/old`));
    put('urls.txt', `${site}/new\n`);
    const indexed = ['--index', '--index-base-url', `${site}/`, 'urls.txt'];
    const split = 'sitemap split FILE -H SITE --base URL -o FOLDER';
    const array = ['--single-line-json', '--parse', 'old.xml'];
    const prepended = ['--prepend=old.xml', 'urls.txt'];
    for (const [args, flag, command] of [
      [['--parse', 'old.xml'], '--parse', 'sitemap read FILE'],
      [array, '--parse', 'sitemap read FILE | jq -sc .'],
      [[...array, '--gzip'], '--parse', 'sitemap read FILE | jq -sc . | gzip'],
      [['--validate', 'old.xml'], '--validate', 'sitemap check FILE'],
      [indexed, '--index', split],
      [
        [...indexed, '--limit', '5', '--gzip'],
        '--index',
        `${split} --limit N --gzip`,
      ],
      [prepended, '--prepend', 'sitemap write OLD NEW'],
      [[...prepended, '--gzip'], '--prepend', 'sitemap write OLD NEW --gzip'],
      [['--gzip', 'urls.txt'], '--gzip', 'sitemap write FILE --gzip'],
      // v10 ignores these two here
      [
        ['--single-line-json', '--validate', 'old.xml'],
        '--validate',
        'sitemap check FILE',
      ],
      [['--limit', '5', 'urls.txt'], '--limit', 'sitemap write FILE'],
    ] as const) {
      const { err } = run([...args]);
      const notes = err.split('\n').filter((line) => /^note: /.test(line));
      assert.deepStrictEqual(notes, [
        `note: ${flag} is deprecated. Use: ${command}`,
      ]);
    }
  });

  it('keeps notes out of the output, and gives none for a file or a version', () => {
    put('--parse', `${site}/a\n`);
    assert.strictEqual(run(['--', '--parse']).err, '');
    assert.strictEqual(run(['--version']).err, '');
    put('old.xml', xml(`${site}/old`));
    assert.doesNotMatch(run(['--parse', 'old.xml']).out, /note/);
  });
});
