import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './lib/scenario.mjs';

const BATCH_BYTES = 256 * 1024;

const size = Number(process.argv[2]);
const out = process.stdout;
const corpus = readFileSync(join(REPO_ROOT, 'tests', 'mocks', 'perf-data.xml'));
const URL_OPEN = Buffer.from('<url>');
const URL_CLOSE = Buffer.from('</url>');
const LOC_CLOSE = Buffer.from('</loc>');
const SEPARATOR = Buffer.from('\n  ');

const first = corpus.indexOf(URL_OPEN);
const entries = [];
for (let start = first; start !== -1;) {
  const end = corpus.indexOf(URL_CLOSE, start) + URL_CLOSE.length;
  entries.push({ start, locEnd: corpus.indexOf(LOC_CLOSE, start), end });
  start = corpus.indexOf(URL_OPEN, end);
}

let pending = 0;
const push = (buf) => {
  out.write(buf);
  pending += buf.length;
};

out.cork();
push(corpus.subarray(0, first));
for (let n = 0; n < size; n++) {
  const pass = Math.floor(n / entries.length);
  const { start, locEnd, end } = entries[n % entries.length];
  push(SEPARATOR);
  push(corpus.subarray(start, locEnd));
  if (pass > 0) {
    push(Buffer.from(`/r${pass}`));
  }
  push(corpus.subarray(locEnd, end));
  if (pending >= BATCH_BYTES) {
    out.uncork();
    pending = 0;
    if (out.writableNeedDrain) {
      await once(out, 'drain');
    }
    out.cork();
  }
}
push(Buffer.from('\n</urlset>\n'));
out.uncork();
