import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  SitemapIndexStream,
  SitemapAndIndexStream,
  xmlLint,
  parseSitemap,
  InvalidNewsFormat,
  NoURLError,
  NoConfigError,
  ChangeFreqInvalidError,
  PriorityInvalidError,
  InvalidVideoFormat,
  InvalidVideoDuration,
  InvalidVideoDescription,
  InvalidAttrValue,
  normalizeURL,
  SitemapStream,
  SitemapItemStream,
  ErrorLevel,
  parseSitemapIndex,
  XMLToSitemapIndexStream,
  XMLToSitemapItemStream,
  IndexObjectStreamToJSON,
  ObjectStreamToJSON,
  ReadlineStream,
} from '../dist/index.js';

describe('sitemap shape', () => {
  it('exports individually as well', () => {
    assert.notStrictEqual(NoURLError, undefined);
    assert.notStrictEqual(InvalidNewsFormat, undefined);
    assert.notStrictEqual(NoConfigError, undefined);
    assert.notStrictEqual(ChangeFreqInvalidError, undefined);
    assert.notStrictEqual(PriorityInvalidError, undefined);
    assert.notStrictEqual(InvalidVideoFormat, undefined);
    assert.notStrictEqual(InvalidVideoDuration, undefined);
    assert.notStrictEqual(InvalidVideoDescription, undefined);
    assert.notStrictEqual(InvalidAttrValue, undefined);
    assert.notStrictEqual(SitemapIndexStream, undefined);
    assert.notStrictEqual(SitemapAndIndexStream, undefined);
    assert.notStrictEqual(parseSitemap, undefined);
    assert.notStrictEqual(xmlLint, undefined);
    assert.notStrictEqual(normalizeURL, undefined);
    assert.notStrictEqual(SitemapStream, undefined);
    assert.notStrictEqual(SitemapItemStream, undefined);
    assert.notStrictEqual(parseSitemapIndex, undefined);
    assert.notStrictEqual(XMLToSitemapIndexStream, undefined);
    assert.notStrictEqual(IndexObjectStreamToJSON, undefined);
  });
});

describe('stream constructors', () => {
  const lineSeparated = false;
  const construct: Record<string, () => unknown> = {
    SitemapStream: () => new SitemapStream(Object.freeze({})),
    SitemapItemStream: () => new SitemapItemStream(Object.freeze({})),
    SitemapIndexStream: () => new SitemapIndexStream(Object.freeze({})),
    SitemapAndIndexStream: () =>
      new SitemapAndIndexStream(
        Object.freeze({
          getSitemapStream: () => {
            throw new Error('not called');
          },
        })
      ),
    XMLToSitemapItemStream: () => new XMLToSitemapItemStream(Object.freeze({})),
    XMLToSitemapIndexStream: () =>
      new XMLToSitemapIndexStream(Object.freeze({})),
    ObjectStreamToJSON: () =>
      new ObjectStreamToJSON(Object.freeze({ lineSeparated })),
    IndexObjectStreamToJSON: () =>
      new IndexObjectStreamToJSON(Object.freeze({ lineSeparated })),
    ReadlineStream: () =>
      new ReadlineStream(Object.freeze({ input: Readable.from([]) })),
  };
  for (const [name, create] of Object.entries(construct)) {
    it(`${name} does not change its options`, () => {
      assert.doesNotThrow(create);
    });
  }

  it('SitemapAndIndexStream honors inherited options', () => {
    const stream = new SitemapAndIndexStream(
      Object.create({
        level: ErrorLevel.THROW,
        lastmodDateOnly: true,
        xslUrl: 'https://example.com/style.xsl',
        getSitemapStream: () => {
          throw new Error('not called');
        },
      })
    );
    assert.strictEqual(stream.level, ErrorLevel.THROW);
    assert.strictEqual(stream.lastmodDateOnly, true);
    assert.strictEqual(stream.xslUrl, 'https://example.com/style.xsl');
  });
});
