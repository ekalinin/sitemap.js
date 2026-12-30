import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatSitemap, renderSitemap } from 'sitemap/xml';
import { count, hostname, join, render, video } from './helpers.ts';

const loc = async (url: unknown): Promise<string | undefined> => {
  const xml = await renderSitemap({ hostname, entries: [url as string] });
  return /<loc>(.*?)<\/loc>/.exec(xml)?.[1];
};

describe('an address', () => {
  it('is a full URL, or a path that starts with / or ./', async () => {
    assert.strictEqual(
      await loc('https://example.com/a?b=1&c=2'),
      'https://example.com/a?b=1&amp;c=2'
    );
    assert.strictEqual(await loc('HTTPS://EXAMPLE.COM'), `${hostname}/`);
    assert.strictEqual(await loc('/'), `${hostname}/`);
    assert.strictEqual(await loc('/über uns'), `${hostname}/%C3%BCber%20uns`);
    assert.strictEqual(await loc('./a'), `${hostname}/a`);
  });

  for (const url of [
    '',
    ' ',
    'about',
    'example.com/a',
    '../a',
    '//evil.example/a',
    '/\\evil.example',
    './/evil.example',
    '#top',
    '?page=2',
    ' https://example.com/a',
    'https://',
    'https://exa mple.com/',
    'javascript:alert(1)',
    'ftp://example.com/a',
    '/a\tb',
    'https://example.com/a\nb',
    `/${'a'.repeat(2048)}`,
    undefined,
    null,
    42,
    {},
  ]) {
    it(`is not ${JSON.stringify(url)?.slice(0, 40)}`, async () => {
      await assert.rejects(loc(url), TypeError);
      await assert.rejects(loc({ url }), TypeError);
    });
  }

  it('must be a full URL without a hostname', async () => {
    assert.match(
      await join(formatSitemap([`${hostname}/a`])),
      /<loc>https:\/\/example\.com\/a<\/loc>/
    );
    await assert.rejects(join(formatSitemap(['/a'])), TypeError);
  });

  it('is shorter than 2,048 characters, as the protocol asks', async () => {
    const longest = `${hostname}/${'a'.repeat(2047 - hostname.length - 1)}`;
    assert.strictEqual(await loc(longest), longest);
    await assert.rejects(loc(`${longest}a`), TypeError);
  });

  it('follows the same rule in images, videos and links', async () => {
    const good = await render({
      url: '/a',
      img: ['/i.jpg', { url: './j.jpg' }],
      video: {
        ...video,
        player_loc: '/p',
        uploader: { name: 'U', info: '/u' },
      },
      links: [{ lang: 'de', url: '/de' }],
    });
    for (const path of ['i.jpg', 'j.jpg', 't.jpg', 'v.mp4', 'p', 'u', 'de']) {
      assert.ok(
        good.xml.includes(`"${hostname}/${path}"`) ||
          good.xml.includes(`>${hostname}/${path}<`),
        path
      );
    }
    assert.deepStrictEqual(good.heard, []);

    const bad = await render({
      url: '/a',
      img: ['i.jpg', '/k.jpg'],
      video: [
        { ...video, thumbnail_loc: 't.jpg' },
        {
          ...video,
          content_loc: 'v.mp4',
          player_loc: '/p',
          uploader: { name: 'U', info: 'u' },
        },
      ],
      links: [{ lang: 'de', url: 'de/' }],
    });
    assert.deepStrictEqual(bad.heard, [
      ['value-dropped', 'img[0]'],
      ['value-dropped', 'video[0]'],
      ['value-dropped', 'video[1].content_loc'],
      ['value-dropped', 'video[1].uploader.info'],
      ['value-dropped', 'links[0]'],
    ]);
    assert.strictEqual(count(bad.xml, '<image:image>'), 1);
    assert.strictEqual(count(bad.xml, '<video:video>'), 1);
    assert.match(bad.xml, /<video:uploader>U<\/video:uploader>/);
  });

  it('says where the path of a hostname goes', async () => {
    const entries = ['/a'];
    await assert.rejects(
      renderSitemap({ hostname: 'https://example.github.io/repo/', entries }),
      /Put the path in the url of each entry/
    );

    await assert.rejects(
      renderSitemap({ hostname: 'ftp://example.com', entries }),
      ({ message }: Error) => !message.includes('Put the path')
    );
  });

  for (const bad of [
    'example.com',
    'https://example.com/blog',
    'https://example.com/?a',
    '',
    'ftp://example.com',
  ]) {
    it(`can't complete a path with the hostname "${bad}"`, async () => {
      await assert.rejects(
        renderSitemap({ hostname: bad, entries: [`${hostname}/a`] }),
        /hostname/
      );
    });
  }
});
