import { Transform, Writable } from 'node:stream';
import { hashOutput } from './output-hash.mjs';

export function countMatches(buf, needle) {
  let count = 0;
  for (let i = buf.indexOf(needle); i !== -1; i = buf.indexOf(needle, i + 1)) {
    count++;
  }
  return count;
}

class TagCounter {
  constructor(needle) {
    this.needle = Buffer.from(needle);
    this.tail = Buffer.alloc(0);
    this.count = 0;
  }

  add(chunk) {
    const { needle } = this;
    const buf = Buffer.concat([this.tail, chunk]);
    this.count += countMatches(buf, needle);
    this.tail = Buffer.from(
      buf.subarray(Math.max(0, buf.length - (needle.length - 1)))
    );
  }
}

export function countingSink(tag = '</url>') {
  const counter = new TagCounter(tag);
  const sink = new Writable({
    write(chunk, _enc, cb) {
      counter.add(chunk);
      hashOutput(chunk);
      cb();
    },
  });
  sink.counter = counter;
  return sink;
}

export function countingPassThrough(tag = '</url>') {
  const counter = new TagCounter(tag);
  const stream = new Transform({
    transform(chunk, _enc, cb) {
      counter.add(chunk);
      cb(null, chunk);
    },
  });
  stream.counter = counter;
  return stream;
}

export function objectCounter() {
  const sink = new Writable({
    objectMode: true,
    write(item, _enc, cb) {
      sink.count++;
      hashOutput(JSON.stringify(item));
      cb();
    },
  });
  sink.count = 0;
  return sink;
}
