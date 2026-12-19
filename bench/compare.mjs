import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { CORPUS_SIZE, urlItems } from './fixtures.mjs';
import { REPO_ROOT } from './lib/scenario.mjs';
import { changeInMedian, median, verdictFor } from './lib/stats.mjs';

const BUILDS = join(REPO_ROOT, 'bench', '.builds');
const CLI_INPUT = join(BUILDS, 'url.txt');
const SIDES = ['base', 'head'];
const MIN_ROUNDS = 5;
const MB = 1024 * 1024;

const SCENARIOS = {
  startup: { hashed: false },
  'cli-startup': { script: 'cli', size: 1, timesCli: true },
  'generate-urls': { size: 100_000 },
  'generate-rich': { size: 20_000 },
  'generate-from-lines': { size: 2 * CORPUS_SIZE },
  'stream-to-promise': { size: 100_000 },
  'split-and-index': { size: 100_000 },
  'parse-xml': { size: 100_000 },
  'parse-index': { size: 200_000 },
  'round-trip': { size: 2 * CORPUS_SIZE },
  'simple-gzip': { size: 100_000, timed: false },
  cli: { size: 100_000, timed: false },
};

const METRICS = [
  ['wall', 'ms', (run) => run.time_wall_clock.value * 1000],
  ['cpu', 'ms', (run) => run.time_cpu.value * 1000],
  ['memory', 'MB', (run) => run.memory_peak_resident.value / MB],
];

let canceled = false;
let child;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    canceled = true;
    child?.kill();
  });
}

const execFileAsync = promisify(execFile);

async function run(command, args, options) {
  if (canceled) throw new Error('Canceled');
  try {
    const running = execFileAsync(command, args, {
      cwd: REPO_ROOT,
      ...options,
    });
    child = running.child;
    const { stdout } = await running;
    return stdout.trim();
  } catch (err) {
    const output = `${err.stdout ?? ''}${err.stderr ?? ''}`.trim();
    throw new Error(
      `${[command, ...args].join(' ')} failed\n${output || err.message}`,
      { cause: err }
    );
  }
}

function parseOptions() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      rounds: { type: 'string', default: '20' },
      threshold: { type: 'string', default: '2' },
      only: { type: 'string' },
      json: { type: 'string' },
    },
  });
  if (positionals.length > 1) {
    throw new Error(
      `Expected one ref, but got: ${positionals.join(' ')}. With npm, put -- before the arguments: npm run bench:compare -- <ref> --rounds 10`
    );
  }
  const rounds = Number(values.rounds);
  if (!Number.isSafeInteger(rounds) || rounds < MIN_ROUNDS) {
    throw new Error(`--rounds must be an integer of at least ${MIN_ROUNDS}`);
  }
  const thresholdPct = Number(values.threshold);
  if (!(thresholdPct > 0)) {
    throw new Error('--threshold must be a percentage above 0');
  }
  const names = values.only?.split(',') ?? Object.keys(SCENARIOS);
  for (const name of names) {
    if (!Object.hasOwn(SCENARIOS, name)) {
      throw new Error(
        `Unknown scenario "${name}". Choose from: ${Object.keys(SCENARIOS).join(', ')}`
      );
    }
  }
  return {
    ref: positionals[0],
    rounds,
    thresholdPct,
    names,
    json: values.json,
  };
}

async function checkHyperfine() {
  const found = await run('hyperfine', ['--version']).catch(() => 'none');
  if (!(Number(found.match(/^hyperfine (\d+)/)?.[1]) >= 2)) {
    throw new Error(
      `This command needs hyperfine 2.0.0 or later (found: ${found}). See https://github.com/sharkdp/hyperfine#installation`
    );
  }
}

async function findBase(ref) {
  const args = ref
    ? ['rev-parse', '--verify', `${ref}^{commit}`]
    : ['merge-base', 'HEAD', 'origin/master'];
  try {
    return await run('git', args);
  } catch (err) {
    throw new Error(
      ref
        ? `Unknown git ref "${ref}"`
        : 'Found no merge base with origin/master. Pass the ref to compare with',
      { cause: err }
    );
  }
}

async function exportSource(side, commit) {
  const env = { ...process.env, GIT_INDEX_FILE: join(BUILDS, `${side}.index`) };
  const git = (...args) => run('git', args, { env });
  await git('read-tree', commit);
  if (side === 'head') await git('add', '--all');
  await git('checkout-index', '--all', `--prefix=${join(BUILDS, side)}/`);
  return git('write-tree');
}

async function buildSides(base, head) {
  await rm(BUILDS, { recursive: true, force: true });
  await mkdir(BUILDS);
  const [url] = urlItems(1);
  await writeFile(CLI_INPUT, `${url}\n`);
  await exportSource('base', base);
  const headTree = await exportSource('head', head);
  const [baseLock, headLock] = await Promise.all(
    SIDES.map((side) =>
      readFile(join(BUILDS, side, 'package-lock.json'), 'utf8')
    )
  );
  for (const side of SIDES) {
    const cwd = join(BUILDS, side);
    // Without its own node_modules, a build resolves this checkout's.
    if (baseLock !== headLock) {
      await run('npm', ['ci', '--ignore-scripts'], { cwd });
    }
    await run('npm', ['run', 'build'], { cwd });
  }
  return headTree !== (await run('git', ['rev-parse', `${head}^{tree}`]));
}

function scenarioArgs(name, side) {
  const { script = name, size } = SCENARIOS[name];
  return [
    join(REPO_ROOT, 'bench', 'scenarios', `${script}.mjs`),
    '--lib',
    join(BUILDS, side),
    ...(size ? ['--size', String(size)] : []),
  ];
}

async function compareOutput(name) {
  const hashes = [];
  for (const side of SIDES) {
    hashes.push(
      await run(process.execPath, [...scenarioArgs(name, side), '--hash'])
    );
  }
  if (SCENARIOS[name].hashed === false) return [];
  if (!hashes.every((hash) => /^[0-9a-f]{64}$/.test(hash))) {
    throw new Error(`${name} printed no output hash`);
  }
  return [{ scenario: name, same: hashes[0] === hashes[1] }];
}

const quote = (arg) => `'${arg.replaceAll("'", `'\\''`)}'`;

async function timeRun(name, side) {
  // A wrapper script would hide the CLI's memory: hyperfine reports only the
  // larger peak of a process and its children.
  const { timesCli } = SCENARIOS[name];
  const args = timesCli
    ? [join(BUILDS, side, 'dist', 'cli.js')]
    : scenarioArgs(name, side);
  const report = await run('hyperfine', [
    '--shell=none',
    '--style=none',
    '--runs=1',
    '--export-json=-',
    ...(timesCli ? [`--input=${CLI_INPUT}`] : []),
    [process.execPath, ...args].map(quote).join(' '),
  ]);
  return JSON.parse(report).results[0].measurements[0];
}

async function compareTimings(name, { rounds, thresholdPct }) {
  const runs = { base: [], head: [] };
  for (let round = 0; round < rounds; round++) {
    for (const side of round % 2 ? SIDES.toReversed() : SIDES) {
      runs[side].push(await timeRun(name, side));
    }
  }
  return METRICS.map(([metric, unit, read]) => {
    const samples = { base: runs.base.map(read), head: runs.head.map(read) };
    const change = changeInMedian(samples.base, samples.head);
    return {
      scenario: name,
      metric,
      unit,
      base: median(samples.base),
      head: median(samples.head),
      ...change,
      verdict: verdictFor(change, thresholdPct),
      samples,
    };
  });
}

const signed = (pct) => `${pct < 0 ? '' : '+'}${pct.toFixed(1)}%`;

function table(timings) {
  const rows = [
    ['Scenario', 'Metric', 'Base', 'Head', 'Change', '95% interval', 'Verdict'],
    ...timings.map((t) => [
      t.scenario,
      t.metric,
      `${t.base.toFixed(1)} ${t.unit}`,
      `${t.head.toFixed(1)} ${t.unit}`,
      signed(t.changePct),
      `${signed(t.lowPct)} to ${signed(t.highPct)}`,
      t.verdict,
    ]),
  ];
  const widths = rows[0].map((_, i) =>
    Math.max(...rows.map((r) => r[i].length))
  );
  const line = (cells) =>
    `| ${cells.map((cell, i) => cell.padEnd(widths[i])).join(' | ')} |`;
  return [
    line(rows[0]),
    line(widths.map((width) => '-'.repeat(width))),
    ...rows.slice(1).map(line),
  ].join('\n');
}

function summary({ timings, outputs }) {
  const list = (verdict) =>
    timings
      .filter((t) => t.verdict === verdict)
      .map((t) => `${t.scenario} ${t.metric} (${signed(t.changePct)})`)
      .join(', ') || 'none';
  const differing = outputs.filter((o) => !o.same).map((o) => o.scenario);
  const output = differing.length
    ? `differs in ${differing.join(', ')}`
    : outputs.length
      ? `same in every scenario checked (${outputs.length})`
      : 'none compared';
  return [
    `- Regressions: ${list('regression')}`,
    `- Improvements: ${list('improvement')}`,
    `- Inconclusive: ${list('inconclusive')}`,
    `- Output: ${output}`,
  ].join('\n');
}

async function main() {
  const options = parseOptions();
  await checkHyperfine();
  const base = await findBase(options.ref);
  const head = await run('git', ['rev-parse', 'HEAD']);

  try {
    console.error('Building both sides');
    const dirty = await buildSides(base, head);

    const outputs = [];
    for (const name of options.names) {
      console.error(`Comparing output: ${name}`);
      outputs.push(...(await compareOutput(name)));
    }
    const timings = [];
    for (const name of options.names) {
      if (SCENARIOS[name].timed === false) continue;
      console.error(`Timing: ${name}`);
      timings.push(...(await compareTimings(name, options)));
    }

    const { rounds, thresholdPct } = options;
    const report = {
      base,
      head,
      dirty,
      rounds,
      thresholdPct,
      timings,
      outputs,
    };
    console.log(`
- Base: ${base}
- Head: ${head}${dirty ? ' plus uncommitted changes' : ''}
- ${rounds} rounds, ${thresholdPct}% threshold, Node.js ${process.version}, ${cpus()[0].model}

${table(timings)}

${summary(report)}`);
    if (options.json) {
      await writeFile(options.json, JSON.stringify(report, null, 2));
    }
  } finally {
    await rm(BUILDS, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (err) {
  console.error(canceled ? 'Canceled' : `Error: ${err.message}`);
  process.exitCode = 1;
}
