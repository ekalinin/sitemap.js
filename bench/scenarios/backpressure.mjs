import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { setupScenario } from '../lib/scenario.mjs';

const ACCEPT_LIMIT = 3000;
const IDLE_TURNS = 20;
const TURN_MS = 5;

const { lib, size, level } = await setupScenario({
  defaultSize: ACCEPT_LIMIT,
});

const stalled = (opts) => new Writable({ ...opts, write() {} });
const item = (i) => ({ url: `https://example.com/${i}` });

async function accepted(stream, makeChunk) {
  let count = 0;
  const offer = () => {
    if (count < size) {
      stream.write(makeChunk(count), () => {
        count++;
        offer();
      });
    }
  };
  offer();
  for (let last = -1; last !== count;) {
    last = count;
    for (let turn = 0; turn < IDLE_TURNS; turn++) {
      await sleep(TURN_MS);
    }
  }
  return count;
}

const generator = new lib.SitemapStream({ level });
generator.pipe(stalled());

const splitter = new lib.SitemapAndIndexStream({
  level,
  getSitemapStream: () => {
    const sitemap = new lib.SitemapStream({ level });
    const file = stalled();
    sitemap.pipe(file);
    return ['https://example.com/sitemap.xml', sitemap, file];
  },
});

const parser = new lib.XMLToSitemapItemStream({ level });
parser.pipe(stalled({ objectMode: true }));
parser.write('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');

for (const [name, count] of [
  ['SitemapStream', await accepted(generator, item)],
  ['SitemapAndIndexStream', await accepted(splitter, item)],
  [
    'XMLToSitemapItemStream',
    await accepted(parser, (i) => `<url><loc>${item(i).url}</loc></url>`),
  ],
]) {
  const ok = count < size;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${name} accepted ${count} of ${size} items with a stalled target`
  );
  if (!ok) process.exitCode = 1;
}
