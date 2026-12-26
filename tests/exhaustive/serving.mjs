// Bounded, exhaustive check of how serveSitemap() replaces its copies.
// Runs the compiled code in dist/ under every order of outside events within
// the bounds in CONFIGS. One step is one outside event plus everything Node.js
// runs before the next setImmediate. Run `npm run build` first.
//
// Not covered: two faults in one run, a fault in the middle of the writer's
// file operations, slow clients, and Windows, where deleting an open file
// behaves differently.
import { AsyncLocalStorage } from 'node:async_hooks';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough, Readable, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const DIST = path.join(ROOT, 'dist');
const TARGET = 'lib/sitemap-serve.js';
const WRITER = 'lib/sitemap-write.js';

const MAX_AGE = 100;

// 'crawl' requests /sitemap.xml and then the last sitemap that it lists, the
// first to disappear when the site shrinks. 'visit' requests /sitemap.xml.
// `ages` is how many times maxAge can pass, `sizes` the page counts that
// entries() can return, and `faults` the failures that one run can contain.
const CONFIGS = [
  { clients: ['crawl', 'visit', 'visit'], ages: 2, sizes: [1, 3], faults: 0 },
  { clients: ['crawl', 'visit'], ages: 2, sizes: [1, 3], faults: 1 },
  { clients: ['crawl', 'crawl'], ages: 3, sizes: [1, 2, 3], faults: 0 },
];

const KNOWN_FINDINGS = [];

// Each variant breaks one step. Add one for each new step that a mistake could
// break. `find` must occur exactly once in the compiled file, so a variant that
// no longer applies fails loudly.
const VARIANTS = [
  {
    name: 'the previous copy is forgotten after a refresh',
    find: 'previous = current;',
    replace: 'previous = undefined;',
    expect: ['listed-stays-served'],
  },
  {
    name: 'a refresh deletes the copy it replaces, not the one before',
    find: 'const old = previous;',
    replace: 'const old = current;',
    expect: ['listed-stays-served'],
  },
  {
    name: 'requests look only in the current copy',
    find: '[copy, previous].find(',
    replace: '[copy].find(',
    expect: ['listed-stays-served'],
  },
  {
    name: 'requests prefer the previous copy',
    find: '[copy, previous].find(',
    replace: '[previous, copy].find(',
    expect: ['right-content'],
  },
  {
    name: 'old copies are never deleted',
    find: 'if (old) {',
    replace: 'if (false) {',
    expect: ['two-copies'],
  },
  {
    name: 'simultaneous requests each start a run',
    find: '(running ??= generate()',
    replace: '(running = generate()',
    expect: ['one-run'],
  },
  {
    name: 'a finished run still counts as running',
    find: 'running = undefined;',
    replace: '',
    expect: ['no-hang'],
  },
  {
    name: 'copies never expire',
    find: 'Date.now() >= copy.expires',
    replace: 'false',
    expect: ['recovers'],
  },
  {
    name: 'a failed refresh is retried on every request',
    find: 'copy.expires = Date.now() + Math.min(maxAge, MAX_RETRY_DELAY) * 1000;',
    replace: '',
    expect: ['one-run'],
  },
  {
    name: 'a run has no time limit',
    find: 'gzip: true, signal }',
    replace: 'gzip: true }',
    expect: ['no-hang'],
  },
  {
    name: 'a failed refresh is not caught',
    find: 'refresh().catch((err) => {',
    replace: 'refresh().then(() => undefined, undefined); ((err) => {',
    expect: ['no-crash'],
  },
  {
    name: 'deleted temporary files are not generated again',
    find: 'current = undefined;',
    replace: '',
    expect: ['never-fails'],
  },
  {
    name: 'a run whose folder was deleted does not start again',
    find: 'if (deleted && canRestart) {',
    replace: 'if (false) {',
    expect: ['never-fails'],
  },
  {
    name: 'a request gives up after two missing copies',
    find: 'MAX_OPEN_ATTEMPTS = 3',
    replace: 'MAX_OPEN_ATTEMPTS = 2',
    expect: ['never-fails'],
  },
  {
    name: 'a request keeps looking for a file that is gone',
    find: 'source.names.delete(name);',
    replace: '',
    expect: ['never-fails'],
  },
  {
    name: 'files stay open after a response',
    find: 'await file?.close();',
    replace: '',
    expect: ['no-leak'],
  },
];

class Violation extends Error {
  constructor(property, message, cause) {
    super(message);
    this.property = property;
    this.why = cause;
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const systemError = (code) => Object.assign(new Error(code), { code });

let escaped = [];
// These handlers also swallow an error that ends this script early.
process.exitCode = 1;
process.on('uncaughtException', (err) => escaped.push(err));
process.on('unhandledRejection', (err) => escaped.push(err));

/** Files in memory. An open file keeps its content after it is deleted. */
class Disk {
  dirs = new Set([tmpdir()]);
  files = new Map();
  temporary = 0;

  inside(p, dir) {
    return p === dir || p.startsWith(dir + path.sep);
  }

  mkdir(dir) {
    for (let d = dir; !this.dirs.has(d); d = path.dirname(d)) this.dirs.add(d);
  }

  mkdtemp(prefix) {
    if (!this.dirs.has(path.dirname(prefix))) throw systemError('ENOENT');
    const dir = `${prefix}${this.temporary++}`;
    this.dirs.add(dir);
    return dir;
  }

  create(p) {
    if (!this.dirs.has(path.dirname(p))) throw systemError('ENOENT');
    const file = { data: '' };
    this.files.set(p, file);
    return file;
  }

  rename(from, to) {
    const file = this.files.get(from);
    if (!file || !this.dirs.has(path.dirname(to))) throw systemError('ENOENT');
    this.files.delete(from);
    this.files.set(to, file);
  }

  remove(target) {
    for (const p of [...this.files.keys()]) {
      if (this.inside(p, target)) this.files.delete(p);
    }
    for (const d of [...this.dirs])
      if (this.inside(d, target)) this.dirs.delete(d);
  }
}

class Response extends Writable {
  statusCode = 200;
  headersSent = false;
  body = '';
  setHeader() {}
  appendHeader() {}
  _write(chunk, encoding, cb) {
    this.headersSent = true;
    this.body += chunk;
    cb();
  }
}

let world;

const requests = new AsyncLocalStorage();

globalThis.__verifyServing = {
  mkdtemp: (prefix) =>
    world.wait('creating the temporary folder', () =>
      world.disk.mkdtemp(prefix)
    ),
  rm: (dir) => world.removal(dir),
  open: (p) => world.openFile(p),
  rmSync: () => undefined,
  existsSync: (dir) => world.disk.dirs.has(dir),
  writer: {
    mkdir: async (dir) => world.disk.mkdir(dir),
    mkdtemp: async (prefix) => world.disk.mkdtemp(prefix),
    rename: async (from, to) => world.disk.rename(from, to),
    rm: async (dir) => world.disk.remove(dir),
    createWriteStream: (p) => {
      const { disk } = world;
      let file;
      return new Writable({
        construct(cb) {
          try {
            file = disk.create(p);
            cb();
          } catch (err) {
            cb(err);
          }
        },
        write(chunk, encoding, cb) {
          file.data += chunk;
          cb();
        },
      });
    },
  },
  zlib: { pass: () => new PassThrough() },
};

const realTimeout = AbortSignal.timeout;
const realNow = Date.now;

const pageURL = (generation, page) =>
  `https://example.com/copy-${generation}/page-${page}`;
const locs = (xml) => [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);

class World {
  constructor(lib, config) {
    world = this;
    escaped = [];
    this.config = config;
    this.disk = new Disk();
    this.now = 0;
    this.agesLeft = config.ages;
    this.faultsLeft = config.faults;
    this.injected = [];
    this.pending = [];
    this.openHandles = 0;
    this.logs = [];
    this.sizes = {};
    this.published = [];
    this.runs = 0;
    this.runDir = undefined;
    this.retryAt = -Infinity;
    this.refreshedCopy = undefined;
    this.cleaned = false;
    this.problem = undefined;
    this.clients = config.clients.map((kind, i) => ({
      name: `${kind === 'crawl' ? 'crawler' : 'visitor'} ${i + 1}`,
      kind,
      request: undefined,
      index: undefined,
      done: false,
    }));
    Date.now = () => this.now;
    AbortSignal.timeout = () => {
      const controller = new AbortController();
      this.timeout = () =>
        controller.abort(new DOMException('timed out', 'TimeoutError'));
      return controller.signal;
    };

    this.handler = lib.serveSitemap({
      hostname: 'https://example.com',
      limit: 1,
      maxAge: MAX_AGE,
      logger: (...args) => this.logs.push(args),
      entries: () => this.source(),
    });
    this.probe = globalThis.__verifyServing.probe;
  }

  wait(name, run, extra = {}) {
    return new Promise((resolve, reject) => {
      const finish = () => {
        try {
          resolve(run());
        } catch (err) {
          reject(err);
        }
      };
      this.pending.push({ name, finish, reject, ...extra });
    });
  }

  removal(dir) {
    return this.wait(
      `deleting copy ${path.basename(dir)}`,
      () => this.disk.remove(dir),
      { fails: 'deleting an old copy fails' }
    );
  }

  openFile(p) {
    const request = requests.getStore();
    request.tried.push(path.dirname(p));
    const name = `${request.client.name}: opening ${path.basename(p)} of copy ${path.basename(path.dirname(p))}`;
    return new Promise((resolve, reject) => {
      this.pending.push({
        name,
        finish: () => {
          const file = this.disk.files.get(p);
          if (!file) {
            this.pending.push({
              name: `${name} reports a missing file`,
              done: '',
              finish: () => reject(systemError('ENOENT')),
            });
            return;
          }
          this.openHandles++;
          resolve({
            createReadStream: () => Readable.from([Buffer.from(file.data)]),
            close: async () => void this.openHandles--,
          });
        },
      });
    });
  }

  source() {
    const { root, generation, current } = this.probe();
    const copy = generation - 1;
    if (!this.disk.dirs.has(this.runDir)) this.runs = 0;
    this.runDir = path.join(root, String(copy));
    this.runs++;
    this.refreshedCopy = current?.dir;
    if (this.runs > 1) this.fail('one-run', 'two runs read entries at once');
    if (current && this.now < current.expires) {
      this.fail('one-run', 'a run started before the copy was due');
    }
    if (current && this.now < this.retryAt) {
      this.fail('one-run', 'a run started right after a failed refresh');
    }
    return new Promise((resolve, reject) => {
      this.pending.push({
        name: `entries() for copy ${copy}`,
        answers: this.config.sizes.map((size) => ({
          name: `entries() returns ${size} page${size > 1 ? 's' : ''} for copy ${copy}`,
          run: () => {
            this.sizes[copy] = size;
            resolve(Array.from({ length: size }, (_, i) => pageURL(copy, i)));
          },
        })),
        reject,
        fails: 'entries() fails',
        timeout: this.timeout,
      });
    });
  }

  fail(property, message, cause) {
    this.problem ??= new Violation(property, message, cause);
  }

  send(client, file) {
    const res = new Response();
    const request = {
      client,
      file,
      res,
      first: Math.max(this.published.length - 1, 0),
      hadCopy: this.published.length > 0,
      tried: [],
      settled: false,
    };
    client.request = request;
    const { handler } = this;
    const answer = requests.run(request, () =>
      handler(
        {
          url: `/${file}`,
          method: 'GET',
          headers: { 'accept-encoding': 'gzip' },
        },
        res
      )
    );
    answer.then(
      () => (request.settled = true),
      (err) => this.fail('no-crash', `the handler rejected: ${err.message}`)
    );
    return request;
  }

  actions() {
    const list = [];
    for (const client of this.clients) {
      if (client.done || client.request) continue;
      const file = client.index ? client.index.next : 'sitemap.xml';
      list.push({
        name: `${client.name} requests /${file}`,
        run: () => this.send(client, file),
      });
    }
    for (const op of this.pending) {
      const take = (run) => () => {
        this.pending.splice(this.pending.indexOf(op), 1);
        run();
      };
      if (op.answers) {
        for (const answer of op.answers) {
          list.push({ name: answer.name, run: take(answer.run) });
        }
      } else {
        list.push({
          name: op.name + (op.done ?? ' finishes'),
          run: take(op.finish),
        });
      }
      if (this.faultsLeft > 0 && op.fails) {
        list.push(
          this.fault(
            op.fails,
            take(() => op.reject(new Error(op.fails)))
          )
        );
      }
      if (this.faultsLeft > 0 && op.timeout) {
        list.push(
          this.fault(
            'entries() never answers, so the run times out',
            take(op.timeout)
          ),
          this.fault(
            'entries() answers only after the run timed out',
            op.timeout
          )
        );
      }
    }
    if (this.agesLeft > 0 && this.clients.some((c) => !c.done && !c.request)) {
      list.push({
        name: 'maxAge passes',
        run: () => {
          this.agesLeft--;
          this.now += MAX_AGE * 1000;
        },
      });
    }
    if (this.faultsLeft > 0 && list.length) {
      const { root, current } = this.probe();
      if (root && this.disk.dirs.has(root)) {
        list.push(
          this.fault('a system cleanup deletes the temporary folder', () => {
            this.cleaned = true;
            this.disk.remove(root);
          })
        );
      }
      if (current) {
        for (const name of current.names) {
          list.push(
            this.fault(
              `a system cleanup deletes ${name} of copy ${path.basename(current.dir)}`,
              () => {
                this.cleaned = true;
                this.disk.remove(path.join(current.dir, name));
              },
              'a system cleanup deletes one file'
            )
          );
        }
      }
      for (const { name, request } of this.clients) {
        if (request && !request.res.destroyed) {
          list.push(
            this.fault(
              `${name} disconnects`,
              () => {
                request.left = true;
                request.res.destroy();
              },
              'a client disconnects'
            )
          );
        }
      }
    }
    return list;
  }

  fault(name, run, kind = name) {
    return {
      name,
      run: () => {
        this.faultsLeft--;
        this.injected.push(kind);
        run();
      },
    };
  }

  key() {
    const { root, generation, current, previous, running, ...unknown } =
      this.probe();
    if (Object.keys(unknown).length) {
      throw new Error(
        `serveSitemap() keeps ${Object.keys(unknown)} between requests. Add it to key() in tests/exhaustive/serving.mjs, then run that with --no-merge. If it never changes, add it to NOT_STATE there instead.`
      );
    }
    const copy = (c) => {
      if (!c) return c;
      const { dir, names, expires, ...others } = c;
      if (Object.keys(others).length) {
        throw new Error(
          `Each copy keeps ${Object.keys(others)}. Add it to key() in tests/exhaustive/serving.mjs, then run that with --no-merge.`
        );
      }
      return [dir, [...names], expires - this.now];
    };
    const active = this.clients.filter((c) => !c.done);
    const oldest = Math.max(
      0,
      Math.min(
        this.published.length - 2,
        ...active.map(({ request, index }) =>
          Math.min(
            request ? request.first - 1 : Infinity,
            index?.position ?? Infinity
          )
        )
      )
    );
    const relevant = Object.entries(this.sizes).filter(
      ([n]) => !(Number(n) < this.published[oldest])
    );
    return JSON.stringify([
      root,
      generation,
      copy(current),
      copy(previous),
      running !== undefined,
      this.refreshedCopy,
      this.agesLeft,
      this.faultsLeft,
      this.injected,
      this.runs,
      this.runDir,
      this.cleaned,
      this.retryAt > this.now,
      relevant,
      this.published,
      this.openHandles,
      [...this.disk.dirs].sort(),
      [...this.disk.files.keys()].sort(),
      this.pending.map((op) => op.name).sort(),
      this.clients.map(({ request: r, index, done }) => [
        done,
        !done && index,
        r && [r.file, r.first, r.hadCopy, r.left, r.tried],
      ]),
    ]);
  }

  observe() {
    const { current, running } = this.probe();
    if (current) {
      const copy = Number(path.basename(current.dir));
      if (this.published.at(-1) !== copy) this.published.push(copy);
    }
    if (this.runs && !running) {
      this.runs = 0;
      if (current?.dir === this.refreshedCopy) {
        this.retryAt = this.now + 60_000;
      }
    }
    if (escaped.length) {
      this.fail('no-crash', `an error escaped: ${escaped[0]?.message}`);
    }
    if (this.logs.length && !this.injected.length) {
      this.fail(
        'never-fails',
        `nothing failed, but "${this.logs[0][1]}" was logged`
      );
    }
    for (const client of this.clients) {
      if (client.request?.settled) this.answered(client);
    }
    if (this.problem) throw this.problem;
  }

  answered(client) {
    const { request } = client;
    client.request = undefined;
    client.done = client.kind === 'visit' || client.index !== undefined;
    if (request.left) {
      client.done = true;
      return;
    }
    const { file, res, first, hadCopy } = request;
    const last = this.published.length - 1;
    const isIndex = file === 'sitemap.xml';
    if (!res.writableFinished) {
      this.fail('no-hang', `${file} was never fully sent`);
      return;
    }
    if (res.statusCode === 500) {
      if (hadCopy || this.cleaned || !this.injected.length) {
        const { tried } = request;
        const cause = !tried.length
          ? 'the run it waited for failed'
          : new Set(tried).size < tried.length
            ? 'it tried the same copy twice'
            : `it gave up after ${tried.length} missing ${tried.length > 1 ? 'copies' : 'copy'}`;
        this.fail(
          'never-fails',
          `${client.name} got 500 for /${file}: ${cause}`,
          cause
        );
      }
      client.done = true;
      return;
    }
    if (res.statusCode === 404) {
      if (isIndex) {
        this.fail('never-fails', `${client.name} got 404 for /${file}`);
      } else if (last <= client.index.position + 1 && !this.cleaned) {
        const refreshes = last - client.index.position;
        this.fail(
          'listed-stays-served',
          `${client.name} got 404 for /${file}, which its index lists, after ${refreshes} refresh${refreshes === 1 ? '' : 'es'}`
        );
      }
      return;
    }
    const position = this.published.findIndex(
      (copy, i) =>
        i >= first - (isIndex ? 0 : 1) &&
        i <= last &&
        res.body.includes('</') &&
        this.matches(res.body, file, copy)
    );
    if (position === -1) {
      this.fail(
        'right-content',
        `${client.name} got the wrong content for /${file}: [${locs(res.body)}]`
      );
      return;
    }
    if (!isIndex || client.kind === 'visit') return;
    const size = this.sizes[this.published[position]];
    if (size === 1) client.done = true;
    else client.index = { position, next: `sitemap-${size - 1}.xml` };
  }

  matches(body, file, copy) {
    const size = this.sizes[copy];
    const part = /-(\d+)/.exec(file)?.[1];
    const index = part === undefined && size > 1;
    if (!body.endsWith(index ? '</sitemapindex>' : '</urlset>')) return false;
    const want = index
      ? Array.from(
          { length: size },
          (_, i) => `https://example.com/sitemap-${i}.xml`
        )
      : [pageURL(copy, part ?? 0)];
    return locs(body).join() === want.join();
  }

  async finish() {
    const stuck = this.clients.find((c) => c.request);
    if (stuck || this.probe().running) {
      throw new Violation(
        'no-hang',
        `every outside event has happened, but ${stuck ? `${stuck.name} has no answer` : 'a run is still going'}`
      );
    }
    if (this.openHandles) {
      throw new Violation(
        'no-leak',
        `${this.openHandles} files are still open`
      );
    }
    const { root } = this.probe();
    const copies = [...this.disk.dirs].filter((d) => path.dirname(d) === root);
    const exempt =
      this.cleaned || this.injected.includes('deleting an old copy fails');
    if (copies.length > 2 && !exempt) {
      throw new Violation('two-copies', `${copies.length} copies are on disk`);
    }

    this.now += 10 * MAX_AGE * 1000;
    this.faultsLeft = 0;
    const visit = async () => {
      const request = this.send(
        { name: 'a later visitor', kind: 'visit' },
        'sitemap.xml'
      );
      await settle();
      while (this.pending.length) {
        const op = this.pending.shift();
        if (op.answers) op.answers[0].run();
        else op.finish();
        await settle();
      }
      return request;
    };
    const before = this.probe().generation;
    await visit();
    const { settled, res } = await visit();
    const { current } = this.probe();
    const newest = current && Number(path.basename(current.dir));
    if (
      !settled ||
      res.statusCode !== 200 ||
      !(newest >= before) ||
      !this.matches(res.body, 'sitemap.xml', newest)
    ) {
      throw new Violation(
        'recovers',
        'after everything works again and maxAge passes, the handler does not serve a new copy'
      );
    }
  }
}

async function explore(lib, config, found, { merge = true, stopWhen } = {}) {
  const steps = new Map();
  const violations = new Map();
  const work = [[]];
  const queued = new Set();
  let runs = 0;
  let initial;

  while (work.length) {
    const prefix = work.pop();
    const trace = [];
    const run = new World(lib, config);
    runs++;
    let state;
    let action;
    try {
      await settle();
      run.observe();
      state = run.key();
      initial ??= state;
      for (let depth = 0; ; depth++) {
        const list = run.actions();
        if (depth >= prefix.length) {
          const id = merge ? state : trace.join('\n');
          if (queued.has(id)) break;
          queued.add(id);
          for (const other of list.slice(1)) {
            work.push([...trace, other.name]);
          }
        }
        if (!list.length) {
          action = undefined;
          await run.finish();
          break;
        }
        const name = prefix[depth] ?? list[0].name;
        action = list.find((a) => a.name === name);
        if (!action) {
          throw new Error('checker bug: a replayed run took a different path');
        }
        trace.push(name);
        action.run();
        await settle();
        run.observe();
        const next = run.key();
        if (!steps.has(state)) steps.set(state, new Map());
        const known = steps.get(state).get(name);
        if (known !== undefined && known !== next) {
          throw new Error(`checker bug: "${name}" led to two different states`);
        }
        steps.get(state).set(name, next);
        state = next;
      }
    } catch (err) {
      if (!(err instanceof Violation)) throw err;
      await settle();
      const { property, message } = err;
      const key = [property, run.injected.join(' + ') || 'no fault', err.why]
        .filter(Boolean)
        .join(' | ');
      const list = violations.get(key) ?? [];
      list.push({ state, last: action?.name, property, message, key });
      violations.set(key, list);
      if (stopWhen?.(key, property)) break;
    }
  }

  const routes = shortestRoutes(steps, initial);
  for (const [key, list] of violations) {
    for (const { state, last, property, message } of list) {
      const trace = [...routes.get(state), ...(last ? [last] : [])];
      const best = found.get(key);
      if (!best || trace.length < best.trace.length) {
        found.set(key, { key, property, message, trace, config });
      }
    }
  }
  return { states: queued.size, runs };
}

function shortestRoutes(steps, initial) {
  const routes = new Map([[initial, []]]);
  for (const [state, route] of routes) {
    for (const [name, next] of steps.get(state) ?? []) {
      if (!routes.has(next)) routes.set(next, [...route, name]);
    }
  }
  return routes;
}

function describe({ message, trace }) {
  return [
    `  ${message}`,
    ...trace.map((step, i) => `    ${i + 1}. ${step}`),
  ].join('\n');
}

function replaceOnce(source, find, replace) {
  return source.split(find).length === 2
    ? source.replace(find, () => replace)
    : undefined;
}

const STAND_INS = {
  [TARGET]: [
    [
      "import { existsSync, rmSync } from 'node:fs';",
      'const { existsSync, rmSync } = globalThis.__verifyServing;',
    ],
    [
      "import { mkdtemp, open, rm } from 'node:fs/promises';",
      'const { mkdtemp, open, rm } = globalThis.__verifyServing;',
    ],
    [
      "import { createGunzip } from 'node:zlib';",
      'const createGunzip = globalThis.__verifyServing.zlib.pass;',
    ],
    [
      'return async (req, res, next) => {',
      `globalThis.__verifyServing.probe = () => ({ LASTING });
    return async (req, res, next) => {`,
    ],
  ],
  [WRITER]: [
    [
      "import { createWriteStream } from 'node:fs';",
      'const { createWriteStream } = globalThis.__verifyServing.writer;',
    ],
    [
      "import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';",
      'const { mkdir, mkdtemp, rename, rm } = globalThis.__verifyServing.writer;',
    ],
    [
      "import { createGzip } from 'node:zlib';",
      'const createGzip = globalThis.__verifyServing.zlib.pass;',
    ],
  ],
};

const NO_STAND_IN = [
  'node:os',
  'node:path',
  'node:stream',
  'node:stream/promises',
  './constants.js',
  './logger.js',
  './sitemap-index-stream.js',
  './sitemap-stream.js',
  './sitemap-write.js',
  './types.js',
  './validation.js',
];
const OUTSIDE_GLOBALS = [
  'createRequire',
  'fetch',
  'getBuiltinModule',
  'performance',
  'setImmediate',
  'setInterval',
  'setTimeout',
];

function reachesOutside(source) {
  const found = [];
  const visit = (node) => {
    if (
      ts.isImportDeclaration(node) ||
      (ts.isExportDeclaration(node) && node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      found.push('import()');
    } else if (ts.isIdentifier(node) && OUTSIDE_GLOBALS.includes(node.text)) {
      found.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(TARGET, source, ts.ScriptTarget.Latest));
  return found.filter((name) => !NO_STAND_IN.includes(name));
}

// Everything else that serveSitemap() or its module declares counts as state.
const NOT_STATE = [
  'MAX_RETRY_DELAY',
  'MAX_TIMER_DELAY',
  'MAX_OPEN_ATTEMPTS',
  'ACCEPTS_GZIP',
  'CLIENT_LEFT',
  // Read only when the process exits
  'foldersToDelete',
  'entries',
  'maxAge',
  'timeout',
  'basePath',
  'logger',
  'generate',
  'refresh',
  'getCopy',
  'openFile',
];

function lastingVariables(name, source) {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest);
  const handler = file.statements.find(
    (node) =>
      ts.isFunctionDeclaration(node) && node.name?.text === 'serveSitemap'
  );
  if (!handler && name === TARGET) {
    throw new Error(
      `dist/${TARGET} no longer declares function serveSitemap(). Update lastingVariables() in tests/exhaustive/serving.mjs.`
    );
  }
  const names = (name) =>
    ts.isIdentifier(name)
      ? [name.text]
      : name.elements.flatMap((e) => (e.name ? names(e.name) : []));
  return [...file.statements, ...(handler?.body.statements ?? [])]
    .filter(ts.isVariableStatement)
    .flatMap(({ declarationList }) => {
      const isConst = declarationList.flags & ts.NodeFlags.Const;
      return declarationList.declarations
        .flatMap((declaration) => names(declaration.name))
        .filter((name) => !isConst || !NOT_STATE.includes(name));
    });
}

async function load(tmp, name, variant) {
  const dir = path.join(tmp, name);
  await fs.cp(DIST, dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'package.json'), '{"type":"module"}');
  for (const [file, edits] of Object.entries(STAND_INS)) {
    let source = await fs.readFile(path.join(DIST, file), 'utf8');
    if (variant && file === TARGET) {
      source = replaceOnce(source, variant.find, variant.replace);
      if (source === undefined) return undefined;
    }
    const lasting = lastingVariables(file, source);
    if (file === WRITER && lasting.length) {
      throw new Error(
        `dist/${file} keeps ${lasting} between requests, and key() in tests/exhaustive/serving.mjs can't see it. Keep it in serveSitemap() instead, or add it to NOT_STATE if it never changes.`
      );
    }
    for (const [find, replace] of edits) {
      source = replaceOnce(
        source,
        find,
        replace.replace('LASTING', lasting.join())
      );
      if (source === undefined) {
        throw new Error(
          `dist/${file} no longer contains exactly one "${find}". Update STAND_INS in tests/exhaustive/serving.mjs.`
        );
      }
    }
    const left = reachesOutside(source);
    if (left.length) {
      throw new Error(
        `dist/${file} uses ${left}, which can reach the disk, clock, or network. Add a stand-in to STAND_INS in tests/exhaustive/serving.mjs, or add it to NO_STAND_IN.`
      );
    }
    await fs.writeFile(path.join(dir, file), source);
  }
  return import(pathToFileURL(path.join(dir, 'index.js')).href);
}

async function checkCode(lib) {
  let code = 0;
  let states = 0;
  const found = new Map();
  for (const config of CONFIGS) {
    states += (await explore(lib, config, found)).states;
  }
  for (const violation of found.values()) {
    const known = KNOWN_FINDINGS.includes(violation.key);
    console.log(`${known ? 'KNOWN FINDING' : 'FAIL'}: ${violation.key}`);
    console.log(describe(violation));
    if (!known) code = 1;
    else code ||= 2;
  }
  for (const key of KNOWN_FINDINGS) {
    if (!found.has(key)) {
      console.log(
        `FIXED: "${key}" no longer occurs; remove it from KNOWN_FINDINGS`
      );
      code = 1;
    }
  }
  console.log(
    `${found.size ? 'CHECKED' : 'PASS'}: serving, all ${states} states`
  );
  return code;
}

async function checkVariants(tmp) {
  let code = 0;
  for (const [n, variant] of VARIANTS.entries()) {
    const lib = await load(tmp, `variant-${n}`, variant);
    if (!lib) {
      console.log(
        `STALE: variant "${variant.name}" no longer matches dist/${TARGET}`
      );
      code = 1;
      continue;
    }
    let caught;
    const stopWhen = (key, property) => {
      if (variant.expect.includes(property) && !KNOWN_FINDINGS.includes(key)) {
        caught ??= key;
      }
      return caught !== undefined;
    };
    for (const config of CONFIGS) {
      await explore(lib, config, new Map(), { stopWhen });
      if (caught) break;
    }
    if (!caught) code = 1;
    console.log(
      `${caught ? 'CAUGHT' : 'MISSED'}: ${variant.name} (${caught ?? `expected ${variant.expect.join(' or ')}`})`
    );
  }
  return code;
}

async function checkMerging(lib) {
  const results = [];
  for (const merge of [true, false]) {
    const found = new Map();
    let runs = 0;
    for (const faults of [0, 1]) {
      const config = {
        clients: ['crawl', 'visit'],
        ages: 1,
        sizes: [1, 2],
        faults,
      };
      runs += (await explore(lib, config, found, { merge })).runs;
    }
    const keys = [...found.values()]
      .map((v) => `${v.key} (${v.trace.length} steps)`)
      .sort();
    console.log(
      `${merge ? 'merged' : 'unmerged'}: ${runs} runs, violations: [${keys.join('; ')}]`
    );
    results.push(keys.join());
  }
  const same = results[0] === results[1];
  console.log(same ? 'PASS: both find the same' : 'FAIL: the results differ');
  return same ? 0 : 1;
}

const only = process.argv[2];
process.setMaxListeners(0);
// Inside node_modules so that the copies resolve dependencies and stay out of
// git.
const cache = path.join(ROOT, 'node_modules/.cache');
let tmp;
let code = 0;
try {
  await fs.mkdir(cache, { recursive: true });
  tmp = await fs.mkdtemp(path.join(cache, 'verify-serving-'));
  if (only === '--no-merge') {
    code = await checkMerging(await load(tmp, 'code'));
  } else {
    if (only !== '--variants') code = await checkCode(await load(tmp, 'code'));
    if (only !== '--code' && (await checkVariants(tmp))) code = 1;
  }
} catch (err) {
  console.error(err);
  code = 1;
} finally {
  Date.now = realNow;
  AbortSignal.timeout = realTimeout;
  if (tmp) await fs.rm(tmp, { recursive: true, force: true });
}
process.exit(code);
