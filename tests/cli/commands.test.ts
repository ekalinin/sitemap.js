import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  helpFor,
  helpForAll,
  isCommand,
  parseCommand,
  UsageError,
  type Name,
} from '../../dist/lib/cli/commands.js';

const names: Name[] = [
  'write',
  'read',
  'check',
  'diff',
  'split',
  'build',
  'serve',
];
const parse = (line: string): unknown => {
  const [name, ...args] = line.split(' ');
  assert.ok(isCommand(name), name);
  return parseCommand(name, args);
};
const site = 'https://e.com';

describe('command lines', () => {
  it('knows its commands, and leaves the rest to v10', () => {
    for (const name of names) assert.ok(isCommand(name));
    for (const other of [
      undefined,
      '',
      'urls.txt',
      '--parse',
      'Read',
      'sync',
      'constructor',
      '__proto__',
    ]) {
      assert.ok(!isCommand(other), other);
    }
  });

  it('parses what makes sense', () => {
    const write = {
      run: 'write',
      files: ['-'],
      hostname: undefined,
      out: undefined,
      skipInvalid: false,
      gzip: false,
    };
    const split = {
      run: 'split',
      files: ['u.txt'],
      hostname: site,
      out: 'p',
      base: undefined,
      limit: undefined,
      gzip: false,
    };
    const build = { run: 'build', config: 'sitemap.config.ts', out: 'p' };
    for (const [line, want] of [
      ['read a.xml', { run: 'read', files: ['a.xml'], fields: undefined }],
      [
        'read -f url,lastmod',
        { run: 'read', files: ['-'], fields: ['url', 'lastmod'] },
      ],
      ['write', write],
      [
        'write a.txt b.txt --gzip',
        { ...write, files: ['a.txt', 'b.txt'], gzip: true },
      ],
      [
        `write -H ${site} -o s.xml -`,
        { ...write, hostname: site, out: 's.xml' },
      ],
      [
        'write a.xml - -o a.xml --skip-invalid',
        { ...write, files: ['a.xml', '-'], out: 'a.xml', skipInvalid: true },
      ],
      ['write -- -a.txt', { ...write, files: ['-a.txt'] }],
      [
        'check --format github u',
        { run: 'check', files: ['u'], hostname: undefined, format: 'github' },
      ],
      [
        'check',
        { run: 'check', files: ['-'], hostname: undefined, format: 'text' },
      ],
      ['diff a b', { run: 'diff', from: 'a', to: 'b' }],
      ['diff a -', { run: 'diff', from: 'a', to: '-' }],
      [
        `split u.txt --hostname ${site} --out p --limit 10`,
        { ...split, limit: 10 },
      ],
      [
        `split u.txt -H ${site} -o p --base /maps --gzip`,
        { ...split, base: '/maps', gzip: true },
      ],
      ['build -o p', { ...build, part: undefined }],
      [
        'build -c a.ts -o p --part 2/8',
        { ...build, config: 'a.ts', part: '2/8' },
      ],
      ['build --finish -o p', { ...build, run: 'finish', files: ['-'] }],
      [
        'build --finish -o p a -',
        { ...build, run: 'finish', files: ['a', '-'] },
      ],
      ['serve', { run: 'serve', config: 'sitemap.config.ts', port: 3000 }],
      ['serve -p 0 -c a.ts', { run: 'serve', config: 'a.ts', port: 0 }],
      ['split --help', { run: 'help', text: helpFor('split') }],
      ['diff -h', { run: 'help', text: helpFor('diff') }],
    ] as const) {
      assert.deepStrictEqual(parse(line), want, line);
    }
  });

  it('refuses the rest, and says how to get help', () => {
    for (const [line, message] of [
      ['split u.txt --out p', /split needs --hostname/],
      [`split u.txt -H ${site}`, /split needs --out/],
      ['read --gzip a.xml', /read: Unknown option '--gzip'/],
      ['read -f url,ulr', /"ulr" is not a field/],
      [`split u -H ${site} --out p --limit 1.5`, /--limit must be a whole/],
      [`split u -H ${site} --out p --limit 0`, /--limit/],
      [`split u -H ${site} --out p --limit 50001`, /1 to 50000/],
      ['write --nope', /nope/],
      ['write -o', /--out/],
      ['write --out=', /--out is empty/],
      ['write - -', /only once/],
      ['diff - -', /only once/],
      ['diff a', /two files, and got 1/],
      ['diff a b c', /got 3/],
      ['build', /build needs --out/],
      ['build -o p a.ts', /build takes no file.*--config a\.ts/],
      ['build -o p --part 2/8 --finish', /not both/],
      ['build -o p --part 0/8', /--part must look like 2\/8, and is "0\/8"/],
      ['build -o p --part 9/8', /--part/],
      ['build -o p --part 2', /--part/],
      ['build --finish -o p - -', /only once/],
      ['serve a.ts', /serve takes no file/],
      ['serve -p 65536', /--port must be a whole number from 0 to 65535/],
      ['serve -p http', /--port/],
      ['check --format xml', /text or github/],
    ] as const) {
      assert.throws(
        () => parse(line),
        (error) => {
          assert.ok(error instanceof UsageError, line);
          assert.match(error.message, message);
          assert.match(error.message, /\nTry 'sitemap \w+ --help'$/);
          return true;
        }
      );
    }
  });

  it('prints the help of the approved design', () => {
    const design = readFileSync(
      new URL('../../docs/design/v11/cli.md', import.meta.url),
      'utf8'
    ).replaceAll('\r\n', '\n');
    // It comes in v11.1
    const [, all] = design.replace(/^ {2}sync .*\n/m, '').split('```text\n');
    assert.strictEqual(helpForAll(), all.split('```')[0]);
    for (const name of names) {
      const [, text] = design.split(`## \`${name}\`\n\n\`\`\`text\n`);
      assert.strictEqual(helpFor(name), text.split('```')[0], name);
    }
  });
});
