import { Transform, Writable } from 'node:stream';

class TagCounter {
  constructor(needle) {
    this.needle = Buffer.from(needle);
    this.tail = Buffer.alloc(0);
    this.count = 0;
  }

  add(chunk) {
    const { needle } = this;
    const buf = Buffer.concat([this.tail, chunk]);
    for (
      let i = buf.indexOf(needle);
      i !== -1;
      i = buf.indexOf(needle, i + 1)
    ) {
      this.count++;
    }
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
    write(_item, _enc, cb) {
      sink.count++;
      cb();
    },
  });
  sink.count = 0;
  return sink;
}
