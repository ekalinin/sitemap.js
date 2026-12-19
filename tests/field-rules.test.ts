// The validator, normalizer, writer and parser must treat a field the same way:
// what one accepts, the next keeps.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  ErrorLevel,
  SitemapStream,
  XMLToSitemapItemStream,
  streamToPromise,
  type SitemapItem,
  type SitemapItemLoose,
  type VideoItemLoose,
} from '../dist/index.js';

const url = 'https://example.com/';
const video = { thumbnail_loc: url, title: 'title', description: 'text' };
const withVideo = (extra: Partial<VideoItemLoose>): SitemapItemLoose => ({
  url,
  video: { ...video, ...extra },
});

async function write(
  item: SitemapItemLoose,
  level = ErrorLevel.THROW
): Promise<string> {
  const stream = new SitemapStream({ level, logger: false });
  stream.end(item);
  return (await streamToPromise(stream)).toString();
}

async function parse(
  xml: string,
  level = ErrorLevel.THROW
): Promise<{ item: SitemapItem; errors: string[] }> {
  const parser = new XMLToSitemapItemStream({ level, logger: false });
  const [item] = await Readable.from([xml]).compose(parser).toArray();
  return { item, errors: parser.errors.map(({ message }) => message) };
}

describe('player_loc:allow_embed', () => {
  it('takes a boolean, like the other yes/no fields', async () => {
    for (const [value, text] of [
      [true, 'yes'],
      [false, 'no'],
    ] as const) {
      const item = Object.freeze(
        withVideo({ player_loc: url, 'player_loc:allow_embed': value })
      );
      Object.freeze(item.video);
      const xml = await write(item);
      assert.match(xml, new RegExp(`<video:player_loc allow_embed="${text}">`));
      const parsed = (await parse(xml)).item;
      assert.strictEqual(parsed.video[0]['player_loc:allow_embed'], text);
    }
  });
});
