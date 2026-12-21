import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstatSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from './lib/scenario.mjs';

const WORK = join(REPO_ROOT, 'bench', '.selftest');
const COPY = join(WORK, 'repo');
const TEMP = join(WORK, 'tmp');

const GENERATOR = 'lib/sitemap-stream.ts';
const SPLITTER = 'lib/sitemap-index-stream.ts';
const PARSER = 'lib/sax-parser-stream.ts';

const insertBefore = (file, find, code) => ({
  file,
  find,
  code: `${code} ${find}`,
});
const keep = (value) => `((this as any).kept ??= []).push(${value});`;
const neverPushBack = (file) => ({
  file,
  find: 'objectMode: true });',
  code: 'objectMode: true, readableHighWaterMark: 1e9 });',
});

const PARSE_URLS_THRICE = insertBefore(
  GENERATOR,
  'callback(null, xml);',
  'for (let n = 0; n < 2; n++) normalizeURL(item, this.hostname, this.lastmodDateOnly);'
);

const CASES = [
  {
    name: 'unchanged code',
    check: compare,
    only: 'startup,generate-urls',
    expected: 'no regression or improvement, same output',
  },
  {
    name: 'slower SitemapStream',
    check: compare,
    head: PARSE_URLS_THRICE,
    only: 'generate-urls',
    metric: 'wall',
    expected: 'generate-urls wall regression, same output',
  },
  {
    name: 'faster SitemapStream',
    check: compare,
    base: PARSE_URLS_THRICE,
    only: 'generate-urls',
    metric: 'wall',
    expected: 'generate-urls wall improvement, same output',
  },
  {
    name: 'unescaped output',
    check: compare,
    head: {
      file: GENERATOR,
      find: 'callback(null, xml);',
      code: "callback(null, xml.replaceAll('&amp;', '&'));",
    },
    only: 'cli',
    expected: 'no regression or improvement, output differs',
  },
  {
    name: 'SitemapStream keeps items',
    check: checkMemory,
    head: insertBefore(
      GENERATOR,
      'callback(null, xml);',
      keep('{ item, xml }')
    ),
    expected: 'heap, generate-urls, exit code 1',
  },
  {
    name: 'SitemapAndIndexStream keeps items',
    check: checkMemory,
    head: insertBefore(SPLITTER, 'this.itemsWritten++;', keep('{ item }')),
    expected: 'heap, split-and-index, exit code 1',
  },
  {
    name: 'XMLToSitemapItemStream keeps items',
    check: checkMemory,
    head: insertBefore(PARSER, 'this.push(item);', keep('item')),
    expected: 'heap, parse-xml, exit code 1',
  },
  {
    name: 'XMLToSitemapItemStream keeps Buffers',
    check: checkMemory,
    head: insertBefore(PARSER, 'this.saxParser.write(data);', keep('data')),
    expected: 'Buffers, parse-xml, exit code 1',
  },
  {
    name: 'SitemapStream ignores backpressure',
    check: checkMemory,
    head: neverPushBack(GENERATOR),
    expected: 'SitemapStream, SitemapAndIndexStream, backpressure, exit code 1',
  },
  {
    name: 'SitemapAndIndexStream ignores backpressure',
    check: checkMemory,
    head: {
      file: SPLITTER,
      find: "sitemap.once('drain', callback);",
      code: 'process.nextTick(callback);',
    },
    expected: 'SitemapAndIndexStream, backpressure, exit code 1',
  },
  {
    name: 'XMLToSitemapItemStream ignores backpressure',
    check: checkMemory,
    head: neverPushBack(PARSER),
    expected: 'XMLToSitemapItemStream, backpressure, exit code 1',
  },
];

const ENV_WITHOUT_GIT_DIR = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
);
const COPY_ENV = {
  ...ENV_WITHOUT_GIT_DIR,
  GIT_CEILING_DIRECTORIES: WORK,
  GIT_CONFIG_GLOBAL: devNull,
  GIT_AUTHOR_NAME: 'selftest',
  GIT_AUTHOR_EMAIL: 'selftest@example.com',
  GIT_COMMITTER_NAME: 'selftest',
  GIT_COMMITTER_EMAIL: 'selftest@example.com',
  TMPDIR: TEMP,
};

let canceled = false;
let child;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    canceled = true;
    try {
      if (child) process.kill(-child.pid, signal);
    } catch {
      // The process group has already exited.
    }
  });
}

async function run(command, { cwd = COPY, env = COPY_ENV } = {}) {
  if (canceled) throw new Error('Canceled');
  // Detached, it leads a process group, so a signal reaches what npm started.
  child = spawn(command, {
    cwd,
    env,
    shell: true,
    detached: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (text) => {
    output += text;
  });
  const [code] = await once(child, 'close');
  child = undefined;
  if (canceled) throw new Error('Canceled');
  return { code, output };
}

async function git(args, options) {
  const { code, output } = await run(`git ${args}`, options);
  if (code !== 0) throw new Error(`git ${args} failed`);
  return output;
}

async function copyRepo() {
  await rm(WORK, { recursive: true, force: true });
  await mkdir(TEMP, { recursive: true });
  const files = await git('ls-files -z --cached --others --exclude-standard', {
    cwd: REPO_ROOT,
    env: process.env,
  });
  for (const file of new Set(files.split('\0'))) {
    const source = join(REPO_ROOT, file);
    const stats = lstatSync(source, { throwIfNoEntry: false });
    // Git lists a nested repository or a submodule as a folder.
    if (!stats || stats.isDirectory()) continue;
    await cp(source, join(COPY, file), { verbatimSymlinks: true });
  }
  await git('init --quiet');
  await git('add --all');
  await git('commit --quiet --message clean');
  await git('tag clean');
}

async function plant(name, { file, find, code }) {
  const path = join(COPY, file);
  const source = await readFile(path, 'utf8').catch(() => '');
  const matches = source.split(find).length - 1;
  if (matches !== 1) {
    throw new Error(
      `Can't plant "${name}": ${file} has ${matches} matches for "${find}", not 1. Update CASES in bench/selftest.mjs`
    );
  }
  await writeFile(
    path,
    source.replace(find, () => code)
  );
}

async function checkOut({ name, base, head }) {
  await git('reset --quiet --hard clean');
  if (base) {
    await plant(name, base);
    await git('commit --quiet --all --message planted');
    await git('checkout --quiet clean -- lib');
  }
  if (head) await plant(name, head);
}

async function compare({ only, metric }) {
  const { code, output } = await run(
    `npm run --silent bench:compare -- HEAD --only ${only} --json ../report.json 2>&1`
  );
  if (code !== 0) return { got: `exit code ${code}`, output };
  const { timings, outputs } = JSON.parse(
    await readFile(join(WORK, 'report.json'), 'utf8')
  );
  const changes = timings
    .filter((t) => !metric || t.metric === metric)
    .filter((t) => ['regression', 'improvement'].includes(t.verdict))
    .map((t) => `${t.scenario} ${t.metric} ${t.verdict}`);
  return {
    got: [
      changes.join(', ') || 'no regression or improvement',
      outputs.every((o) => o.same) ? 'same output' : 'output differs',
    ].join(', '),
    output,
  };
}

async function checkMemory() {
  const { code, output } = await run('npm run --silent test:memory 2>&1');
  const failures = output.match(
    /heap(?= out of memory)|^Buffers(?= took)|(?<=^FAIL )\S+/gm
  );
  return {
    got: [...(failures ?? []), `exit code ${code}`].join(', '),
    output,
  };
}

async function main() {
  try {
    await copyRepo();
    for (const testCase of CASES) await checkOut(testCase);

    for (const testCase of CASES) {
      await checkOut(testCase);
      const { got, output } = await testCase.check(testCase);
      const ok = got === testCase.expected;
      console.log(
        `${ok ? 'ok  ' : 'FAIL'} ${testCase.name} | expected: ${testCase.expected} | got: ${got}`
      );
      if (!ok) {
        console.log(output);
        process.exitCode = 1;
      }
    }
  } finally {
    await rm(WORK, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (err) {
  console.error(canceled ? 'Canceled' : `Error: ${err.message}`);
  process.exitCode = 1;
}
