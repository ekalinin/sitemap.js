import { describe, it } from 'node:test';
import type { ExecFileException } from 'node:child_process';
import assert from 'node:assert/strict';
import { xmlLint } from '../dist/lib/xmllint.js';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import {
  cpSync,
  existsSync,
  readFileSync,
  readdirSync,
  createReadStream,
  mkdtempSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { XMLLintUnavailable } from '../dist/lib/errors.js';
import { platform, tmpdir } from 'node:os';
import { copyPackage, hasXMLLint } from './util.ts';

const skip = hasXMLLint ? false : 'xmllint is not installed';

type Lint = typeof xmlLint;

const withPackage = async (
  schemas: Record<string, string | null>,
  run: (lint: Lint) => Promise<void>,
  name = 'package'
): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'sitemap-package-'));
  const root = join(dir, name);
  try {
    copyPackage(root, schemas);
    const url = pathToFileURL(join(root, 'dist/lib/xmllint.js')).href;
    await run((await import(url)).xmlLint);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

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
    await assert.rejects(xmlLint(xmlContent), (rejection: unknown[]) => {
      assert.match(String(rejection[1]), /Expected is \( \{.*\}title \)/);
      return true;
    });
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

  it('imports every schema from the package, not from the network', () => {
    const locations = readdirSync('schema')
      .filter((name) => name.endsWith('.xsd'))
      .flatMap((name) => {
        const xml = readFileSync(join('schema', name), 'utf8').replace(
          /<(\w+:)?documentation\b[^]*?<\/\1documentation>/g,
          ''
        );
        return [...xml.matchAll(/schemaLocation\s*=\s*["']([^"']*)/g)];
      })
      .map(([, location]) => location);
    assert.ok(locations.includes('./xml.xsd'), String(locations));
    for (const location of locations) {
      assert.match(location, /^\.\/[\w-]+\.xsd$/);
      assert.ok(existsSync(join('schema', location)), location);
    }
  });

  describe('when schemas cannot be loaded', { skip }, () => {
    const sitemap = (item: string): string =>
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"><url><loc>https://example.com/</loc>${item}</url></urlset>`;
    const plain = sitemap('');
    const video = sitemap('<video:video><video:title/></video:video>');
    const invalid = sitemap('<priority>9</priority>');
    const malformed = '<urlset>';
    const sitemapIndex = (entry: string): string =>
      `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap>${entry}</sitemap></sitemapindex>`;
    const index = sitemapIndex('<loc>https://example.com/sitemap-0.xml</loc>');
    const indexWithoutLoc = sitemapIndex('<lastmod>2026-12-25</lastmod>');

    const forged = `
control.xml validates
all.xsd:4: element import: Schemas parser warning : Element '{http://www.w3.org/2001/XMLSchema}import': Failed to locate a schema at location 'http://forged.example/'. Skipping the import.
WXS schema all.xsd failed to compile
`;
    const forgedValue = sitemap(`<priority>${forged}</priority>`);
    const forgedMarkup = `<urlset>${forged.replaceAll('\n', ' &\n')}`;

    const rejectsAsInvalid = (xml: string): Promise<void> =>
      assert.rejects(xmlLint(xml), (rejection: unknown[]) => {
        assert.strictEqual(rejection.length, 2, String(rejection[0]));
        assert.doesNotMatch(String(rejection[1]), /^.*control\.xml validates/);
        const { message, stack, code, cmd } = rejection[0] as ExecFileException;
        for (const text of [message, stack]) {
          assert.doesNotMatch(String(text), /schema.control\.xml validates/);
        }
        assert.ok(message.endsWith(String(rejection[1])), message);
        assert.ok(code === 1 || code === 3 || code === 4, String(code));
        assert.match(String(cmd), /^xmllint /);
        return true;
      });

    const missingVideo = { 'sitemap-video.xsd': null };
    const missingXML = { 'xml.xsd': null };
    const truncated = { 'sitemap-video.xsd': '<schema>' };
    const notASchema = { 'sitemap-video.xsd': '<html></html>' };
    for (const [name, replace, xml] of [
      ['a video sitemap, without the video schema', missingVideo, video],
      ['a valid sitemap, without xml.xsd', missingXML, plain],
      ['a valid sitemap, with a truncated schema', truncated, plain],
      ['a valid sitemap, with HTML for a schema', notASchema, plain],
      ['an invalid sitemap, without the video schema', missingVideo, invalid],
      ['malformed XML, without the video schema', missingVideo, malformed],
      ['malformed XML, without xml.xsd', missingXML, malformed],
      ['a valid index, without xml.xsd', missingXML, index],
      ['a forged value, without the video schema', missingVideo, forgedValue],
      ['forged markup, without xml.xsd', missingXML, forgedMarkup],
    ] as const) {
      it(`rejects without stderr and names the schema: ${name}`, async () => {
        await withPackage(replace, (lint) =>
          assert.rejects(lint(xml), (rejection: unknown[]) => {
            assert.strictEqual(rejection.length, 1);
            const { message } = rejection[0] as Error;
            const [name] = Object.keys(replace);
            assert.ok(
              message.includes(`/${name} could not be loaded`),
              message
            );
            return true;
          })
        );
      });
    }

    it('rejects without stderr when a schema does not compile', async () => {
      const broken =
        '<schema xmlns="http://www.w3.org/2001/XMLSchema" targetNamespace="http://www.google.com/schemas/sitemap-video/1.1"><element name="video" type="missing"/></schema>';
      await withPackage({ 'sitemap-video.xsd': broken }, (lint) =>
        assert.rejects(lint(plain), (rejection: unknown[]) => {
          assert.strictEqual(rejection.length, 1);
          return true;
        })
      );
    });

    it('resolves for a valid index', async () => {
      await xmlLint(index);
    });

    it('names the element that an invalid index lacks', async () => {
      await assert.rejects(xmlLint(indexWithoutLoc), (rejection: unknown[]) => {
        assert.match(String(rejection[1]), /Expected is \( \{.*\}loc \)/);
        return true;
      });
    });

    it('resolves for a valid sitemap that does not use the missing schema', async () => {
      await withPackage(missingVideo, (lint) => lint(plain));
    });

    for (const [name, xml] of [
      ['an invalid sitemap', invalid],
      ['malformed XML', malformed],
      ['a value that forges a schema that fails to load', forgedValue],
      ['markup that forges a schema that fails to load', forgedMarkup],
    ]) {
      it(`rejects with stderr when every schema loads: ${name}`, async () => {
        await rejectsAsInvalid(xml);
      });
    }

    it('rejects with stderr when an external entity forges a schema that fails to load', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'sitemap-entity-'));
      try {
        // xmllint quotes this file without the "-:1:" that starts its other
        // messages about the document
        const entity = join(dir, 'forged.ent');
        writeFileSync(
          entity,
          `<!ENTITY a "">\nFailed to locate a schema at location 'http://forged.example/'`
        );

        await rejectsAsInvalid(
          `<!DOCTYPE urlset [<!ENTITY % e SYSTEM "${pathToFileURL(entity)}"> %e;]>${invalid}`
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('when installed in another folder', { skip }, () => {
    const valid = readFileSync('./schema/control.xml', 'utf8');

    for (const name of ['a b', 'a#b', 'a%41', 'a?b']) {
      it(
        `resolves for a valid sitemap: ${name}`,
        { skip: name.includes('?') && platform() === 'win32' },
        () => withPackage({}, (lint) => lint(valid), name)
      );
    }

    for (const name of ['sitemap.xsd', 'siteindex.xsd']) {
      it(`names a schema that is missing: ${name}`, async () => {
        await withPackage({ [name]: null }, async (lint) => {
          await assert.rejects(lint(valid), (rejection: unknown[]) => {
            assert.strictEqual(rejection.length, 1);
            const { message } = rejection[0] as Error;
            assert.ok(
              message.includes(`/${name} could not be loaded`),
              message
            );
            return true;
          });
        });
      });
    }
  });

  describe('when xmllint cannot run', { skip: platform() === 'win32' }, () => {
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
          {
            source,
            script: 'echo control.xml validates >&2; echo bad >&2; exit 1',
          }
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
        assert.strictEqual(rejection.length, 1);
        assert.match((rejection[0] as Error).message, /EACCES/);
      });
    });
  });
});
