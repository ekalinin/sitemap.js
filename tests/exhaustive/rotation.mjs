// Bounded, exhaustive check of sitemap rotation in SitemapAndIndexStream.
// Runs the compiled code in dist/ under every order of outside events within
// the bounds in CONFIGS. One step is one outside event plus everything Node.js
// runs before the next setImmediate. Run `npm run build` first.
//
//   --code       check the code only
//   --variants   check only that each broken variant fails
//
// Not covered: calls made in the middle of a step, two faults in one run, and
// streams between the sitemap and the write stream, such as createGzip().
import { createWriteStream } from 'node:fs';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const DIST = path.join(ROOT, 'dist');
const TARGET = 'lib/sitemap-index-stream.js';

// With `backpressure`, the sitemap and its write stream each buffer one entry,
// so the second item in a sitemap waits for 'drain' until the explorer finishes
// the file's pending operation. Without it, or at limit 1, nothing waits.
// `faults` is how many failures one run may contain.
const CONFIGS = [];
for (const faults of [0, 1]) {
  for (const items of [0, 1, 2, 3, 4]) {
    for (const limit of [1, 2]) {
      for (const backpressure of limit > 1 ? [false, true] : [false]) {
        CONFIGS.push({ items, limit, backpressure, faults });
      }
    }
  }
}

// Limits a JavaScript caller might pass. The constructor must either reject
// one or honor it.
const LIMIT_VALUES = [1, 2, 3, 1.5, 2.5, 0, 0.5, -1, 50001, Infinity, NaN];
const LIMIT_ITEMS = 7;

// Violations, as "property | fault", that the current code is known to have.
const KNOWN_FINDINGS = [
  // Destroying a SitemapStream that has taken its last entry, but still has
  // XML to pass on to a slow file, leaves that file waiting for end() forever.
  'no-hang | SitemapStream destroyed after finish',
];

// Limits that the current code is known to mishandle. Reported on every run,
// with exit code 2. Remove an entry once the code rejects or honors it.
const KNOWN_LIMIT_FINDINGS = [];

// Each variant breaks one step of the protocol. Add one for each new step that
// a mistake could break. `find` must occur exactly once in the compiled file, so
// a variant that no longer applies fails loudly.
const VARIANTS = [
  {
    name: 'rotation does not wait for the closing sitemap to finish',
    find: 'await current.finished;',
    replace: '',
    // The second applies if the code checks the file itself and fails.
    expect: ['finish-before-next', 'no-false-failure'],
  },
  {
    name: 'rotation happens one item late',
    find: 'this.itemsWritten % this.limit !== 0',
    replace: 'this.itemsWritten % (this.limit + 1) !== 0',
    expect: ['limit'],
  },
  {
    name: '_flush ends the index without closing the last sitemap',
    find: 'this.closeCurrentSitemap()\n            .then(() => {',
    replace: 'Promise.resolve()\n            .then(() => {',
    expect: ['complete-output'],
  },
  {
    name: '_destroy leaves the write stream open',
    find: 'this.current?.target?.destroy();',
    replace: '',
    expect: ['no-leak'],
  },
  {
    name: 'a failed sitemap no longer stops the whole stream',
    find: 'finishedBoth.catch((err) => this.destroy(err));',
    replace: 'finishedBoth.catch(() => undefined);',
    expect: ['no-hang'],
  },
  {
    name: 'a destroyed write stream counts as finished',
    find: 'stream?.writableFinished === false',
    replace: 'false',
    expect: ['complete-output'],
  },
  {
    name: 'rotation continues after the stream is destroyed',
    find: 'if (this.destroyed) {',
    replace: 'if (false) {',
    expect: ['stopped-stays-stopped'],
  },
  {
    name: 'a failed sitemap is reported outside the stream',
    find: 'finishedBoth.catch((err) => this.destroy(err));',
    replace: '',
    expect: ['no-crash'],
  },
  {
    name: 'a full sitemap does not slow the caller down',
    find: "sitemap.once('drain', callback);",
    replace: 'process.nextTick(callback);',
    expect: ['backpressure'],
  },
];

class Violation extends Error {
  constructor(property, message) {
    super(message);
    this.property = property;
  }
}

/** Replays a prefix of choices, then takes the first option at each new one. */
class Chooser {
  constructor(prefix) {
    this.taken = prefix;
    this.sizes = [];
    this.position = 0;
  }

  pick(options) {
    const i = this.position++;
    if (i === this.taken.length) this.taken.push(0);
    this.sizes[i] = options.length;
    if (this.taken[i] >= options.length) {
      throw new Error('checker bug: a replayed run took a different path');
    }
    return options[this.taken[i]];
  }

  /** The next path in depth-first order, or undefined when all are done. */
  next() {
    const path = this.taken.slice(0, this.position);
    while (path.length) {
      const last = path.length - 1;
      if (++path[last] < this.sizes[last]) return path;
      path.pop();
    }
    return undefined;
  }
}

// Node runs every nextTick and promise callback before the next setImmediate,
// so after this the code can do nothing more until an outside event arrives.
const settle = () => new Promise((resolve) => setImmediate(resolve));

const pageURL = (n) => `https://example.com/page-${n}`;
const sitemapURL = (i) => `https://example.com/sitemap-${i}.xml`;
const locs = (xml) => [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);

// Errors that escape the stream would crash a user's process.
let escaped = [];
process.on('uncaughtException', (err) => escaped.push(err));
process.on('unhandledRejection', (err) => escaped.push(err));

/** Runs one order of events and throws a Violation if a property breaks. */
async function runOnce(lib, config, chooser, trace, injected) {
  const { items, limit, backpressure } = config;
  const highWaterMark = backpressure ? 1 : undefined;
  let faults = config.faults;
  const files = [];
  const pending = [];
  let indexXML = '';
  let written = 0;
  let ended = false;
  let sawEnd = false;
  let callerDestroyed = false;
  let callbackViolation;
  const errors = [];
  escaped = [];

  // A real fs.WriteStream over an fs whose operations finish when the
  // explorer says so.
  const openFile = (i) => {
    const file = { i, xml: '', opened: false, closed: false };
    const op = (name, onSuccess, cb) =>
      pending.push({
        name: `${name} of sitemap-${i}.xml`,
        finish: () => cb(null, onSuccess()),
        fail: () => {
          // close() releases the descriptor even when it reports an error.
          if (name === 'close') file.closed = true;
          cb(new Error(`${name} failed`));
        },
      });
    const fakeFs = {
      open: (p, flags, mode, cb) =>
        op('open', () => ((file.opened = true), 100 + i), cb),
      write: (fd, buf, off, len, pos, cb) =>
        op(
          'write',
          () => ((file.xml += buf.toString('utf8', off, off + len)), len),
          cb
        ),
      close: (fd, cb) => op('close', () => void (file.closed = true), cb),
    };
    file.target = createWriteStream(`sitemap-${i}.xml`, {
      fs: fakeFs,
      highWaterMark,
    });
    file.sitemap = new lib.SitemapStream({ highWaterMark, logger: false });
    file.sitemap.pipe(file.target);
    files.push(file);
    return file;
  };

  const getSitemapStream = (i) => {
    trace.push(`getSitemapStream(${i}) is called`);
    const fail = (property, message) => {
      callbackViolation ??= new Violation(property, message);
    };
    if (stream.destroyed) {
      fail(
        'stopped-stays-stopped',
        `sitemap ${i} was started after the stream was destroyed`
      );
    }
    if (i !== files.length) {
      fail('limit', `expected sitemap number ${files.length}, got ${i}`);
    }
    for (const f of files) {
      if (!f.target.writableFinished || !f.xml.endsWith('</urlset>')) {
        fail(
          'finish-before-next',
          `sitemap ${i} was started before sitemap-${f.i}.xml was fully written`
        );
      }
    }
    const options = ['return a valid tuple'];
    if (faults > 0) options.push('throw', 'return an invalid index URL');
    const choice = chooser.pick(options);
    if (choice !== options[0]) {
      faults--;
      injected.push(`getSitemapStream ${choice}`);
      trace.push(`  getSitemapStream(${i}) chooses to ${choice}`);
    }
    if (choice === 'throw') throw new Error('callback failed');
    const file = openFile(i);
    const url = choice === options[0] ? sitemapURL(i) : 'not-a-url';
    return [url, file.sitemap, file.target];
  };

  const stream = new lib.SitemapAndIndexStream({
    limit,
    getSitemapStream,
    level: lib.ErrorLevel.THROW,
    logger: false,
  });
  stream.on('error', (err) => errors.push(err));
  stream.on('end', () => (sawEnd = true));
  stream.on('data', (chunk) => (indexXML += chunk));

  const fault = (name, run, kind = name) => ({
    name,
    run: () => {
      faults--;
      injected.push(
        kind.replace(/ ?(of )?(sitemap-\d+\.xml|sitemap \d+|item \d+)/, '')
      );
      run();
    },
  });

  const stage = (s) =>
    s.writableFinished
      ? 'after finish'
      : s.writableEnded
        ? 'between end() and finish'
        : 'before end()';

  const actions = () => {
    const list = [];
    if (!stream.destroyed && !ended) {
      if (written < items) {
        const write = (url) => () => {
          written++;
          stream.write({ url });
        };
        list.push({
          name: `caller writes item ${written + 1}`,
          run: write(pageURL(written)),
        });
        if (faults > 0) {
          list.push(
            fault(
              `caller writes item ${written + 1} with a relative URL`,
              write('relative')
            )
          );
        }
      } else {
        list.push({
          name: 'caller calls end()',
          run: () => {
            ended = true;
            stream.end();
          },
        });
      }
    }
    for (const op of pending) {
      const take = (how) => () => {
        pending.splice(pending.indexOf(op), 1);
        op[how]();
      };
      list.push({ name: `${op.name} finishes`, run: take('finish') });
      if (faults > 0) list.push(fault(`${op.name} fails`, take('fail')));
    }
    // Once every other event is done, a late fault has nothing to disturb.
    if (faults > 0 && list.length) {
      if (!stream.destroyed) {
        list.push(
          fault('caller destroys the stream', () => {
            callerDestroyed = true;
            stream.destroy();
          })
        );
      }
      for (const f of files) {
        if (!f.target.destroyed) {
          list.push(
            fault(
              `the write stream of sitemap-${f.i}.xml is destroyed`,
              () => f.target.destroy(),
              `write stream destroyed ${stage(f.target)}`
            )
          );
        }
        if (!f.sitemap.destroyed) {
          list.push(
            fault(
              `the SitemapStream of sitemap ${f.i} is destroyed`,
              () => f.sitemap.destroy(),
              `SitemapStream destroyed ${stage(f.sitemap)}`
            )
          );
        }
      }
    }
    return list;
  };

  const checkStep = () => {
    if (callbackViolation) throw callbackViolation;
    if (escaped.length) {
      throw new Violation(
        'no-crash',
        `an error escaped the stream: ${escaped[0]?.message}`
      );
    }
    if (errors.length > 1) {
      throw new Violation('no-crash', `${errors.length} 'error' events`);
    }
    for (const f of files) {
      const count = locs(f.xml).length;
      if (!(count <= limit)) {
        throw new Violation(
          'limit',
          `sitemap-${f.i}.xml holds ${count} items; the limit is ${limit}`
        );
      }
    }
    // An item stays in the stream's own buffer until its sitemap has room, which
    // is what tells the caller to slow down.
    for (const f of files) {
      if (f.sitemap.writableNeedDrain && stream.writableLength === 0) {
        throw new Violation(
          'backpressure',
          `the stream asked for more items while sitemap ${f.i} was full`
        );
      }
    }
    if (sawEnd) checkComplete();
  };

  // A stream that reports success must have written everything.
  const checkComplete = () => {
    const fail = (message) => {
      throw new Violation(
        'complete-output',
        `the stream reported success, but ${message}`
      );
    };
    for (const f of files) {
      if (!f.target.writableFinished || !f.xml.endsWith('</urlset>')) {
        fail(`sitemap-${f.i}.xml is not fully written`);
      }
    }
    const want = Array.from({ length: items }, (_, n) => pageURL(n));
    const got = files.flatMap((f) => locs(f.xml));
    if (want.join() !== got.join()) {
      fail(`the files hold [${got}] instead of [${want}]`);
    }
    if (!indexXML.endsWith('</sitemapindex>')) fail('the index is not closed');
    if (locs(indexXML).join() !== files.map((f) => sitemapURL(f.i)).join()) {
      fail(`the index lists [${locs(indexXML)}]`);
    }
  };

  await settle();
  checkStep();
  for (;;) {
    const list = actions();
    if (!list.length) break;
    const action = chooser.pick(list);
    trace.push(action.name);
    action.run();
    await settle();
    checkStep();
  }

  // Nothing outside is left to happen, so the stream must be done.
  if (!stream.closed) {
    throw new Violation(
      'no-hang',
      'every outside event has happened, but the stream never finished or failed'
    );
  }
  if (!injected.length && !sawEnd) {
    throw new Violation(
      'no-false-failure',
      `nothing went wrong outside the stream, but it failed: ${errors[0]?.message}`
    );
  }
  if (!sawEnd && !errors.length && !callerDestroyed) {
    throw new Violation(
      'no-hang',
      'the stream stopped without success, an error, or a destroy() call'
    );
  }
  for (const f of files) {
    if (
      (f.opened && !f.closed) ||
      !f.target.destroyed ||
      !f.sitemap.destroyed
    ) {
      throw new Violation(
        'no-leak',
        `the stream is closed, but sitemap-${f.i}.xml is still open`
      );
    }
  }
}

/**
 * Checks every order for one config. Adds to `found` the shortest violation
 * for each pair of property and injected fault.
 */
async function explore(lib, config, found, stopWhen = () => false) {
  let runs = 0;
  let prefix = [];
  while (prefix) {
    const chooser = new Chooser(prefix);
    const trace = [];
    const injected = [];
    runs++;
    try {
      await runOnce(lib, config, chooser, trace, injected);
    } catch (err) {
      if (!(err instanceof Violation)) throw err;
      // Let the abandoned run settle so it cannot disturb the next one.
      await settle();
      const { property, message } = err;
      const key = `${property} | ${injected.join(' + ') || 'no fault'}`;
      const best = found.get(key);
      if (!best || trace.length < best.trace.length) {
        found.set(key, { key, property, message, trace, config });
      }
      if (stopWhen(key, property)) break;
    }
    prefix = chooser.next();
  }
  return runs;
}

function describe({ property, message, trace, config }) {
  const { items, limit, backpressure, faults } = config;
  return [
    `  ${message}`,
    `  with ${items} items, limit ${limit}, ${backpressure ? 'backpressure' : 'no backpressure'}, at most ${faults} faults:`,
    ...trace.map((step, i) => `    ${i + 1}. ${step}`),
  ].join('\n');
}

/** Returns why `limit` is mishandled, or undefined if it is fine. */
async function checkLimitValue(lib, limit) {
  const config = {
    items: LIMIT_ITEMS,
    limit,
    backpressure: false,
    faults: 0,
  };
  try {
    new lib.SitemapAndIndexStream({ limit, getSitemapStream: () => undefined });
  } catch {
    return undefined; // Rejected up front, which is fine.
  }
  try {
    await runOnce(lib, config, new Chooser([]), [], []);
  } catch (err) {
    if (!(err instanceof Violation)) throw err;
    await settle();
    return err.message;
  }
  return undefined;
}

async function checkCode(lib) {
  let total = 0;
  let code = 0;
  const found = new Map();
  for (const config of CONFIGS) total += await explore(lib, config, found);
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
    `${found.size ? 'CHECKED' : 'PASS'}: rotation, all ${total} event orders`
  );

  for (const limit of LIMIT_VALUES) {
    const problem = await checkLimitValue(lib, limit);
    const known = KNOWN_LIMIT_FINDINGS.some((v) => Object.is(v, limit));
    if (problem && known) {
      console.log(`KNOWN FINDING: limit ${limit} is accepted: ${problem}`);
      code ||= 2;
    } else if (problem) {
      console.log(`FAIL: limit ${limit} is accepted: ${problem}`);
      code = 1;
    } else if (known) {
      console.log(
        `FIXED: limit ${limit} is now handled; remove it from KNOWN_LIMIT_FINDINGS`
      );
      code = 1;
    }
  }
  if (!code) console.log(`PASS: limit values ${LIMIT_VALUES.join(', ')}`);
  return code;
}

async function checkVariants() {
  const source = await fs.readFile(path.join(DIST, TARGET), 'utf8');
  // Inside node_modules so that the copies resolve dependencies and stay out
  // of git.
  const cache = path.join(ROOT, 'node_modules/.cache');
  await fs.mkdir(cache, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(cache, 'verify-rotation-'));
  let code = 0;
  try {
    for (const [n, variant] of VARIANTS.entries()) {
      if (source.split(variant.find).length !== 2) {
        console.log(
          `STALE: variant "${variant.name}" no longer matches dist/${TARGET}`
        );
        code = 1;
        continue;
      }
      const dir = path.join(tmp, String(n));
      await fs.cp(DIST, dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'package.json'), '{"type":"module"}');
      await fs.writeFile(
        path.join(dir, TARGET),
        source.replace(variant.find, () => variant.replace)
      );
      const lib = await import(pathToFileURL(path.join(dir, 'index.js')).href);
      let ok = false;
      const found = new Map();
      // A finding that the unbroken code also has does not count as a catch.
      const catches = (key, property) =>
        (ok ||=
          variant.expect.includes(property) && !KNOWN_FINDINGS.includes(key));
      for (const config of CONFIGS) {
        await explore(lib, config, found, catches);
        if (ok) break;
      }
      if (!ok) code = 1;
      console.log(
        `${ok ? 'CAUGHT' : 'MISSED'}: ${variant.name} (${ok ? [...found.keys()].at(-1) : `expected ${variant.expect.join(' or ')}`})`
      );
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
  return code;
}

const only = process.argv[2];
let code = 0;
if (only !== '--variants') {
  code = await checkCode(
    await import(pathToFileURL(path.join(DIST, 'index.js')).href)
  );
}
if (only !== '--code') {
  const variants = await checkVariants();
  if (variants) code = 1;
}
process.exit(code);
