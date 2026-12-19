import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { SitemapStream, streamToPromise } from '../dist/lib/sitemap-stream.js';
import { SitemapIndexStream } from '../dist/lib/sitemap-index-stream.js';
import { XMLToSitemapItemStream } from '../dist/lib/sitemap-parser.js';
import { InvalidXSLUrlError } from '../dist/lib/errors.js';
import { ErrorLevel } from '../dist/lib/types.js';
import type { SitemapItem, SitemapItemLoose } from '../dist/lib/types.js';

const off = { news: false, xhtml: false, image: false, video: false };
const url = 'https://example.com/';
const xhtmlNS = 'xmlns:xhtml="http://www.w3.org/1999/xhtml"';

async function write(
  items: SitemapItemLoose[],
  xmlns: typeof off & { custom?: string[] }
): Promise<string> {
  const stream = new SitemapStream({ level: ErrorLevel.THROW, xmlns });
  Readable.from(items).pipe(stream);
  return (await streamToPromise(stream)).toString();
}

describe('xmlns.custom', () => {
  const create = (...custom: string[]) =>
    new SitemapStream({ xmlns: { ...off, custom } });

  it('rejects an unescaped & in a value', () => {
    for (const value of ['a?b=1&c=2', '&', '&amp', '&nbsp;', '&#;', '&#x;']) {
      assert.throws(() => create(`xmlns:x="${value}"`), /unescaped "&"/, value);
    }
  });

  it('accepts escaped references in a value', async () => {
    const custom = 'xmlns:x="urn:a?b&amp;c&#38;d&#x26;e&quot;"';
    const xml = await write([{ url }], { ...off, custom: [custom] });
    assert.ok(xml.includes(custom));
  });

  it('rejects characters that XML does not allow', () => {
    const values = ['\0', '\u0001', '\uFFFE', '\uD800'];
    values.push('&#0;', '&#1;', '&#xFFFE;', '&#xD800;', '&#x110000;');
    values.push('&#xD83D;&#xDE00;');
    for (const value of values) {
      assert.throws(
        () => create(`xmlns:x="a${value}b"`),
        /characters that XML does not allow/,
        JSON.stringify(value)
      );
    }
  });

  it('rejects a repeated declaration or attribute', () => {
    assert.throws(
      () => create('xmlns:x="urn:x"', 'xmlns:x="urn:y"'),
      /declares xmlns:x more than once/
    );

    assert.throws(
      () => create('xmlns:x="urn:x"', 'x:a="1"', 'x:a="2"'),
      /declares x:a more than once/
    );
  });

  it('rejects a built-in prefix only while its option is on', () => {
    assert.throws(
      () =>
        new SitemapStream({
          xmlns: { ...off, xhtml: true, custom: [xhtmlNS] },
        }),
      /declares xmlns:xhtml more than once.*set xmlns.xhtml to false/
    );
    assert.doesNotThrow(() => create(xhtmlNS));
  });

  it('rejects an attribute whose prefix is not declared', () => {
    assert.throws(
      () => create('xsi:schemaLocation="a b"'),
      /undeclared prefix "xsi"/
    );
  });

  it('accepts a declaration after the attribute that uses it', () => {
    assert.doesNotThrow(() =>
      create('xsi:schemaLocation="a b"', 'xmlns:xsi="urn:xsi"')
    );
  });

  it('accepts attributes with a built-in, custom or xml prefix', () => {
    assert.doesNotThrow(() => {
      create('xmlns:xsi="urn:xsi"', 'xsi:schemaLocation="a b"');
      create('xml:lang="en"');
      new SitemapStream({
        xmlns: { ...off, xhtml: true, custom: ['xhtml:a="1"'] },
      });
    });
  });
});

describe('xslUrl', () => {
  it('rejects characters that XML does not allow', () => {
    for (const char of ['\0', '\u0001', '\u001F', '\uFFFE', '\uD800']) {
      const xslUrl = `${url}a${char}b.xsl`;
      assert.throws(() => new SitemapStream({ xslUrl }), InvalidXSLUrlError);
      assert.throws(
        () => new SitemapIndexStream({ xslUrl }),
        InvalidXSLUrlError
      );
    }
  });

  it('accepts non-ASCII characters', () => {
    assert.doesNotThrow(() => new SitemapStream({ xslUrl: `${url}é😀.xsl` }));
  });
});

describe('a namespace that the xmlns option turns off', () => {
  const uses: Record<string, Partial<SitemapItemLoose>> = {
    news: {
      news: {
        publication: { name: 'n', language: 'en' },
        publication_date: '2012-07-16',
        title: 't',
      },
    },
    xhtml: { links: [{ lang: 'en', url }] },
    image: { img: [{ url }] },
    video: { video: [{ thumbnail_loc: url, title: 't', description: 'd' }] },
  };
  for (const [prefix, fields] of Object.entries(uses)) {
    it(`is declared on each <url> that uses ${prefix}`, async () => {
      const xml = await write([{ url }, { url, ...fields }], off);
      assert.ok(
        xml.includes(
          `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${url}</loc></url><url xmlns:${prefix}="http`
        ),
        xml
      );
      assert.strictEqual(xml.split('xmlns:').length, 2, xml);
    });

    it(`is read back without an error when a <url> declares ${prefix}`, async () => {
      const xml = await write([{ url }, { url, ...fields }], off);
      const parser = new XMLToSitemapItemStream({ level: ErrorLevel.THROW });
      const items: SitemapItem[] = [];
      for await (const item of Readable.from([xml]).pipe(parser)) {
        items.push(item);
      }
      assert.strictEqual(items.length, 2);
      assert.deepStrictEqual(parser.errors, []);
    });
  }

  it('is not declared for text that only looks like a tag', async () => {
    const title = '<xhtml:link>';
    const xml = await write([{ url, img: [{ url, title }] }], off);
    assert.ok(!xml.includes('xmlns:xhtml'), xml);
  });

  it('covers androidLink and ampLink', async () => {
    for (const field of ['androidLink', 'ampLink']) {
      const xml = await write([{ url, [field]: url }], off);
      assert.ok(xml.includes(`<url ${xhtmlNS}>`), xml);
    }
  });

  it('is not declared again if xmlns.custom declares it', async () => {
    const xml = await write([{ url, ...uses.xhtml }], {
      ...off,
      custom: [xhtmlNS],
    });
    assert.ok(xml.includes('<url><loc>'), xml);
  });

  it('follows the head that was written, not a later change to xmlns', async () => {
    const stream = new SitemapStream({ xmlns: { ...off } });
    stream.write({ url });
    stream.xmlns = { ...off, xhtml: true };
    stream.write({ url, ...uses.xhtml });
    stream.end();
    const xml = (await streamToPromise(stream)).toString();
    assert.ok(xml.includes(`<url ${xhtmlNS}>`), xml);
  });
});
