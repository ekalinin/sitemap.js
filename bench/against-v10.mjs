import { spawnSync } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { richItems, urlItems } from './fixtures.mjs';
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

const v10Stream = async () => {
  const { SitemapStream } = await import('../dist/index.js');
  return (items, sink) =>
    pipeline(
      Readable.from(items),
      new SitemapStream({ logger: failOnLog }),
      sink
    );
};
const v11Format = async () => {
  const { formatSitemap } = await import('../dist/lib/xml/index.js');
  const onIssue = ({ path, message }) => {
    // Every page of write-rich has news, and Google reads 1,000
    if (path !== 'news') failOnLog('warn', path, message);
  };
  return (items, sink) =>
    pipeline(items, (source) => formatSitemap(source, { onIssue }), sink);
};

const JOBS = {
  'write-urls': {
    pages: 50_000, // The most that one sitemap holds
    passes: 6,
    v10: { load: v10Stream, items: urlItems },
    new: { load: v11Format, items: urlItems },
  },
  'write-rich': {
    pages: 20_000, // About 40 MB, and a sitemap holds 50 MB at most
    passes: 3,
    v10: { load: v10Stream, items: (size) => sharedRichItems(size, 'yes') },
    new: { load: v11Format, items: (size) => sharedRichItems(size, true) },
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
  const { load, items } = sides[side] ?? sides.v10;
  const kept =
    side === 'hungry' ? Buffer.alloc(64 * 1024 * 1024, 1) : undefined;
  const run = await load();
  const started = performance.now();
  for (let i = 0; i < passes; i++) {
    const sink = new Writable({ write: (_chunk, _encoding, done) => done() });
    await run(items(pages), sink);
  }
  if (side === 'slow') {
    const until = started + 1.3 * (performance.now() - started);
    while (performance.now() < until);
  }
  const ms = performance.now() - started;
  const mb = process.resourceUsage().maxRSS / 1024;

  // Not measured: proof that the run above did the work
  const sink = countingSink();
  await run(items(pages), sink);
  if (sink.counter.count !== pages) {
    throw new Error(`${name} wrote ${sink.counter.count} pages on ${side}`);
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
