import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createGunzip, gunzipSync } from 'node:zlib';
import {
  CORPUS_SIZE,
  CORPUS_XML,
  indexXml,
  richItems,
  urlItems,
} from './fixtures.mjs';
import { failOnLog } from './lib/scenario.mjs';
import { countingSink } from './lib/sinks.mjs';
import { changeInMedian, median } from './lib/stats.mjs';

const SCRIPT = fileURLToPath(import.meta.url);
const LIMIT_PCT = 10;

/** Pages that both versions write in the same way. */
function* sharedRichItems(size, familyFriendly) {
  for (const item of richItems(size)) {
    item.video[0].family_friendly = familyFriendly;
    // v11 leaves out captions and titles
    item.img = item.img.map(({ url }) => ({ url }));
    // v11 warns about each old news date
    item.news.publication_date = '2999-01-01T00:00:00.000Z';
    yield item;
  }
}

const discard = () =>
  new Writable({ write: (_chunk, _encoding, done) => done() });

// Each side returns a function that does the job once. With `count`, it returns the
// number of entries, which proves that the job was done. Counting isn't measured.

const v10Stream = (items) => async () => {
  const { SitemapStream } = await import('../dist/index.js');
  return async ({ pages, count }) => {
    const sink = count ? countingSink() : discard();
    await pipeline(
      Readable.from(items(pages)),
      new SitemapStream({ logger: failOnLog }),
      sink
    );
    return sink.counter?.count;
  };
};
const v11Format = (items) => async () => {
  const { formatSitemap } = await import('../dist/lib/xml/index.js');
  const onIssue = ({ path, message }) => {
    // Every page of write-rich has news, and Google reads 1,000
    if (path !== 'news') failOnLog('warn', path, message);
  };
  return async ({ pages, count }) => {
    const sink = count ? countingSink() : discard();
    await pipeline(
      items(pages),
      (source) => formatSitemap(source, { onIssue }),
      sink
    );
    return sink.counter?.count;
  };
};

const urlsXml = function* (size) {
  yield Buffer.from(
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
  );
  let chunk = '';
  for (const url of urlItems(size)) {
    chunk += `<url><loc>${url.replaceAll('&', '&amp;')}</loc><lastmod>2026-12-01</lastmod></url>\n`;
    if (chunk.length > 65_536) {
      yield Buffer.from(chunk);
      chunk = '';
    }
  }
  yield Buffer.from(`${chunk}</urlset>`);
};
const corpusXml = () => createReadStream(CORPUS_XML);

/** Counts only entries with an address, because v10 gives an empty one for a bad address. */
const urlCounter = () => {
  const sink = new Writable({
    objectMode: true,
    write({ url }, _encoding, done) {
      if (url.startsWith('https://')) sink.count++;
      done();
    },
  });
  sink.count = 0;
  return sink;
};

const v10Read = (name, xml) => async () => {
  const lib = await import('../dist/index.js');
  return async ({ pages }) => {
    const sink = urlCounter();
    const parser = new lib[name]({ logger: false });
    await pipeline(xml(pages), parser, sink);
    return sink.count;
  };
};
const v11Read = (name, xml) => async () => {
  const lib = await import('../dist/lib/xml/index.js');
  return async ({ pages }) => {
    const sink = urlCounter();
    const read = (source) => lib[name](source, { onIssue: () => undefined });
    await pipeline(xml(pages), read, sink);
    return sink.count;
  };
};

/** Both versions take the same call, and make the same files. */
const writeSet = (entryPoint, options) => async () => {
  const { writeSitemap } = await import(entryPoint);
  return async ({ pages, count }) => {
    const dir = await mkdtemp(join(tmpdir(), 'sitemap-against-v10-'));
    try {
      const { files } = await writeSitemap({
        hostname: 'https://www.example.com',
        entries: urlItems(pages),
        dir,
        ...options,
      });
      if (!count) return undefined;
      let found = 0;
      for (const file of files) {
        const data = await readFile(file);
        const xml = String(options.gzip ? gunzipSync(data) : data);
        found += xml.split('<url>').length - 1;
      }
      return found;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
};
const writeSetJob = (options) => ({
  pages: 1_000_000,
  passes: 1,
  v10: writeSet('../dist/index.js', options),
  new: writeSet('../dist/lib/files/index.js', options),
});

/** Serves about 41 MB, gzipped and not, to a client that throws it away. */
const serve = (entryPoint) => async () => {
  const { serveSitemap } = await import(entryPoint);
  return async ({ pages, count }) => {
    const handler = serveSitemap({
      hostname: 'https://www.example.com',
      limit: 50_000,
      entries: () => longUrls(pages),
    });
    const server = createServer(handler).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address();
    try {
      let found = 0;
      for (const encoding of ['gzip', 'identity']) {
        const req = request({
          host: '127.0.0.1',
          port,
          path: '/sitemap.xml',
          headers: { 'accept-encoding': encoding },
        }).end();
        const [res] = await once(req, 'response');
        const sink = count ? countingSink() : discard();
        const isGzip = res.headers['content-encoding'] === 'gzip';
        if (isGzip !== (encoding === 'gzip')) throw new Error('Wrong encoding');
        await (count && isGzip
          ? pipeline(res, createGunzip(), sink)
          : pipeline(res, sink));
        found = sink.counter?.count;
      }
      return found;
    } finally {
      server.close();
      server.closeAllConnections();
    }
  };
};
function* longUrls(size) {
  const path = 'a-long-title-of-a-page/'.repeat(33);
  for (let i = 0; i < size; i++) yield `/${path}${i}`;
}

const JOBS = {
  'write-urls': {
    pages: 50_000, // The most that one sitemap holds
    passes: 6,
    v10: v10Stream(urlItems),
    new: v11Format(urlItems),
  },
  'write-rich': {
    pages: 20_000, // About 40 MB, and a sitemap holds 50 MB at most
    passes: 3,
    v10: v10Stream((size) => sharedRichItems(size, 'yes')),
    new: v11Format((size) => sharedRichItems(size, true)),
  },
  'read-urls': {
    pages: 50_000,
    passes: 4,
    v10: v10Read('XMLToSitemapItemStream', urlsXml),
    new: v11Read('readSitemap', urlsXml),
  },
  'read-corpus': {
    pages: CORPUS_SIZE,
    passes: 2,
    v10: v10Read('XMLToSitemapItemStream', corpusXml),
    new: v11Read('readSitemap', corpusXml),
  },
  'read-index': {
    pages: 50_000,
    passes: 4,
    v10: v10Read('XMLToSitemapIndexStream', indexXml),
    new: v11Read('readIndex', indexXml),
  },
  'write-set': writeSetJob({}),
  'write-set-gzip': writeSetJob({ gzip: true }),
  serve: {
    pages: 50_000,
    passes: 1,
    v10: serve('../dist/index.js'),
    new: serve('../dist/lib/files/index.js'),
  },
};

const { values } = parseArgs({
  options: {
    only: { type: 'string', default: Object.keys(JOBS).join() },
    rounds: { type: 'string', default: '10' },
    head: { type: 'string', default: 'new' },
    selftest: { type: 'boolean', default: false },
    child: { type: 'string' },
  },
});

if (values.child) await runOnce(values.child, values.head);
else if (values.selftest) selfTest();
else if (!compareAll(values.head)) process.exitCode = 1;

/** `slow` and `hungry` are v10 with a planted fault. */
async function runOnce(name, side) {
  const { pages, passes, ...sides } = JOBS[name];
  const kept =
    side === 'hungry' ? Buffer.alloc(64 * 1024 * 1024, 1) : undefined;
  const run = await (sides[side] ?? sides.v10)();
  const started = performance.now();
  for (let i = 0; i < passes; i++) await run({ pages });
  if (side === 'slow') {
    const until = started + 1.3 * (performance.now() - started);
    while (performance.now() < until);
  }
  const ms = performance.now() - started;
  const mb = process.resourceUsage().maxRSS / 1024;

  const count = await run({ pages, count: true });
  if (count !== pages) {
    throw new Error(`${name} did ${count} pages on ${side}`);
  }
  console.log(JSON.stringify({ ms, mb, kept: kept?.length }));
}

function sample(name, side) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [SCRIPT, '--child', name, '--head', side],
    { encoding: 'utf8' }
  );
  if (status !== 0) throw new Error(`${name} on ${side} failed: ${stderr}`);
  return JSON.parse(stdout);
}

/** Alternates the sides, so that both see the same noise. Returns what is past the limit. */
function compare(name, head) {
  const samples = { base: [], head: [] };
  for (let i = 0; i < Number(values.rounds); i++) {
    const order = ['base', 'head'];
    for (const side of i % 2 ? order.reverse() : order) {
      samples[side].push(sample(name, side === 'base' ? 'v10' : head));
    }
  }
  const failed = [];
  for (const [key, label, unit] of [
    ['ms', 'time', 'ms'],
    ['mb', 'peak memory', 'MB'],
  ]) {
    const [base, now] = [samples.base, samples.head].map((side) =>
      side.map((one) => one[key])
    );
    const { changePct, lowPct, highPct } = changeInMedian(base, now);
    const isPast = changePct > LIMIT_PCT;
    if (isPast) failed.push(label);
    console.log(
      `${isPast ? 'FAIL' : 'ok  '} ${name} ${label}: v10 ${median(base).toFixed(0)} ${unit}, ${head} ${median(now).toFixed(0)} ${unit}, ${changePct.toFixed(1)}% (95% interval ${lowPct.toFixed(1)}% to ${highPct.toFixed(1)}%)`
    );
  }
  return failed;
}

function compareAll(head) {
  return values.only
    .split(',')
    .map((name) => compare(name, head))
    .every((failed) => failed.length === 0);
}

function selfTest() {
  for (const [head, want] of [
    ['v10', ''],
    ['slow', 'time'],
    ['hungry', 'peak memory'],
  ]) {
    const got = compare('write-urls', head).join();
    const isRight = got === want;
    if (!isRight) process.exitCode = 1;
    console.log(
      `${isRight ? 'ok  ' : 'FAIL'} ${head} should fail on ${want || 'nothing'}, and failed on ${got || 'nothing'}`
    );
  }
}
