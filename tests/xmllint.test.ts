import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { xmlLint } from '../dist/lib/xmllint.js';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import {
  cpSync,
  readFileSync,
  createReadStream,
  mkdtempSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { XMLLintUnavailable } from '../dist/lib/errors.js';
import { platform, tmpdir } from 'node:os';
import { hasXMLLint } from './util.ts';

const skip = hasXMLLint ? false : 'xmllint is not installed';

describe('xmllint', () => {
  it('returns a promise', { timeout: 10000, skip }, async () => {
    const xmlContent = readFileSync('./tests/mocks/cli-urls.json.xml', 'utf8');
    const p = xmlLint(xmlContent);
    assert.ok(p instanceof Promise);
    await p.catch(() => {});
  });

  it(
    'resolves when complete with string content',
    { timeout: 60000, skip },
    async () => {
      const xmlContent = readFileSync(
        './tests/mocks/cli-urls.json.xml',
        'utf8'
      );
      const result = await xmlLint(xmlContent);
      assert.ok(typeof result === 'undefined');
    }
  );

  it(
    'resolves when complete with stream content',
    { timeout: 60000, skip },
    async () => {
      const xmlStream = createReadStream('./tests/mocks/cli-urls.json.xml');
      const result = await xmlLint(xmlStream);
      assert.ok(typeof result === 'undefined');
    }
  );

  it(
    'finds the bundled schema whatever the working directory is',
    { timeout: 60000, skip },
    async () => {
      const xmlContent = readFileSync(
        './tests/mocks/cli-urls.json.xml',
        'utf8'
      );
      const cwd = process.cwd();
      process.chdir(tmpdir());
      try {
        // Previously the schema was searched for relative to process.cwd(),
        // so this threw "Schema directory not found" outside the repo
        await xmlLint(xmlContent);
      } finally {
        process.chdir(cwd);
      }
    }
  );

  it('rejects when invalid', { timeout: 60000, skip }, async () => {
    const xmlContent = readFileSync(
      './tests/mocks/cli-urls.json.bad.xml',
      'utf8'
    );
    await assert.rejects(() => xmlLint(xmlContent));
  });

  it(
    'rejects without stderr when the source fails',
    { timeout: 60000, skip },
    async () => {
      await assert.rejects(
        xmlLint(createReadStream('no-such-file.xml')),
        (rejection: unknown[]) => {
          assert.strictEqual(rejection.length, 1);
          assert.match((rejection[0] as Error).message, /ENOENT/);
          return true;
        }
      );
    }
  );

  describe('when xmllint cannot run', { skip: platform() === 'win32' }, () => {
    // Runs xmlLint with PATH pointing at a temp dir that holds only `files`
    const withPath = async (
      files: Record<string, number>,
      check: (rejection: unknown[]) => void,
      {
        source = '<urlset/>',
        script = '',
      }: { source?: string | Readable; script?: string } = {}
    ): Promise<void> => {
      const dir = mkdtempSync(join(tmpdir(), 'sitemap-xmllint-'));
      const path = process.env.PATH;
      try {
        for (const [name, mode] of Object.entries(files)) {
          writeFileSync(join(dir, name), `#!/bin/sh\n${script}\n`, { mode });
        }
        process.env.PATH = dir;
        await assert.rejects(xmlLint(source), (rejection: unknown[]) => {
          check(rejection);
          return true;
        });
      } finally {
        process.env.PATH = path;
        rmSync(dir, { recursive: true, force: true });
      }
    };

    it('rejects with XMLLintUnavailable when xmllint is missing', async () => {
      await withPath({}, ([error]) => {
        assert.ok(error instanceof XMLLintUnavailable);
      });
    });

    for (const [name, xml] of [
      ['a string', (): string => '<a/>'.repeat(500_000)],
      [
        'a stream',
        (): Readable => Readable.from(Array(100).fill('<a/>'.repeat(5000))),
      ],
    ] as const) {
      it(`reports the verdict when xmllint exits before it reads ${name}`, async () => {
        const source = xml();
        await withPath(
          { xmllint: 0o755 },
          (rejection) => {
            assert.strictEqual(rejection.length, 2);
            assert.strictEqual(rejection[1], 'bad\n');
          },
          { source, script: 'echo bad >&2; exit 1' }
        );
        if (typeof source !== 'string') {
          assert.ok(source.destroyed);
        }
      });
    }

    it('rejects without stderr when the schema is missing', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'sitemap-xmllint-'));
      try {
        cpSync('dist/lib', join(dir, 'lib'), { recursive: true });
        writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
        const copy = await import(
          pathToFileURL(join(dir, 'lib', 'xmllint.js')).href
        );
        await assert.rejects(copy.xmlLint('<urlset/>'), (rejection) => {
          assert.match((rejection as Error[])[0].message, /Schema not found/);
          return true;
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('rejects without stderr when xmllint is not executable', async () => {
      await withPath({ xmllint: 0o644 }, (rejection) => {
        // No stderr element: the xml was never validated, so callers must
        // not report it as invalid
        assert.strictEqual(rejection.length, 1);
        assert.match((rejection[0] as Error).message, /EACCES/);
      });
    });
  });
});
