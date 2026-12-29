import type { Source } from './types.js';

type Chunk = string | Uint8Array;

// The reader keeps the entries of one piece in memory
const PIECE_LENGTH = 65_536;

/** The stream may have failed already, and then the reader has thrown its error. */
const cancel = <T>(reader: ReadableStreamDefaultReader<T>): void => {
  reader.cancel().catch(() => undefined);
};

async function* readAll<T>(
  reader: ReadableStreamDefaultReader<T>
): AsyncGenerator<T> {
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    cancel(reader);
  }
}

/**
 * The items, and how to stop them. The iterator of a stream can't do that while a read waits,
 * and gzip is read ahead, so one often does.
 */
export function stoppable<T>(source: Iterable<T> | AsyncIterable<T>): {
  items: Iterable<T> | AsyncIterable<T>;
  stop: () => void;
} {
  if (source instanceof ReadableStream) {
    const reader = (source as ReadableStream<T>).getReader();
    return { items: readAll(reader), stop: () => cancel(reader) };
  }
  const { destroy } = Object(source) as { destroy?: unknown };
  return {
    items: source,
    stop: () => {
      if (typeof destroy === 'function') destroy.call(source);
    },
  };
}

/**
 * A generator that `stoppable()` can stop while it waits. `hold` takes what stops the source that it reads now.
 * To leave a generator, `return()` waits for the pending read, which may never answer.
 */
export function destroyable<T>(
  run: (hold: (stop: () => void) => void) => AsyncGenerator<T>
): AsyncGenerator<T> & { destroy: () => void } {
  let isDestroyed = false;
  let stop = (): void => undefined;
  const hold = (next: () => void): void => {
    stop = next;
    // The source came after the signal
    if (isDestroyed) stop();
  };
  return Object.assign(run(hold), {
    destroy() {
      isDestroyed = true;
      stop();
    },
  });
}

async function* chunksOf(source: Source): AsyncGenerator<Chunk> {
  if (typeof source === 'string') {
    yield source;
    return;
  }
  const isList =
    typeof source === 'object' &&
    source !== null &&
    (Symbol.asyncIterator in source || Symbol.iterator in source);
  if (!isList) {
    throw new TypeError('The source must be text, or a stream or list of it');
  }
  for await (const chunk of source) {
    if (typeof chunk !== 'string' && !(chunk instanceof Uint8Array)) {
      throw new TypeError(
        'Each chunk of the source must be text or a Uint8Array. Put a single one in a list'
      );
    }
    if (chunk.length > 0) yield chunk;
  }
}

async function* gunzip(chunks: AsyncIterator<Chunk>): AsyncGenerator<Chunk> {
  let failure: { error: unknown } | undefined;
  const zipped = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      try {
        const { done, value } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(value as Uint8Array<ArrayBuffer>);
      } catch (error) {
        failure = { error };
        throw error;
      }
    },
  });
  try {
    yield* zipped.pipeThrough(new DecompressionStream('gzip'));
  } catch (error) {
    if (failure) throw failure.error;
    throw new TypeError("Can't read the gzip data", { cause: error });
  }
}

const isGzip = (start: Chunk): boolean =>
  typeof start !== 'string' && start[0] === 0x1f && start[1] === 0x8b;

/** The chunks of a source, unzipped if they are gzip. */
async function* unzipped(source: Source): AsyncGenerator<Chunk> {
  const { items, stop } = stoppable<Chunk>(source);
  const chunks = chunksOf(items);
  let isReadAhead = false;
  try {
    let start = await chunks.next();
    if (start.done) return;
    // It takes two bytes to detect gzip
    if (typeof start.value !== 'string' && start.value.length === 1) {
      const next = await chunks.next();
      if (!next.done && typeof next.value !== 'string') {
        const both = new Uint8Array(1 + next.value.length);
        both.set(start.value);
        both.set(next.value, 1);
        next.value = both;
      } else {
        yield start.value;
      }
      start = next;
      if (start.done) return;
    }
    const first = start.value;
    const all = (async function* () {
      yield first;
      yield* chunks;
    })();
    if (isGzip(first)) {
      isReadAhead = true;
      yield* gunzip(all);
      isReadAhead = false;
    } else {
      yield* all;
    }
  } finally {
    if (isReadAhead) {
      stop();
      // Not awaited, because it waits for the pending read. The error of that read is of no use now
      chunks.return(undefined).catch(() => undefined);
    } else {
      await chunks.return(undefined);
    }
  }
}

/** A source in pieces of a limited size. */
export async function* piecesOf(source: Source): AsyncGenerator<Chunk> {
  for await (const chunk of unzipped(source)) {
    for (let i = 0; i < chunk.length; i += PIECE_LENGTH) {
      yield typeof chunk === 'string'
        ? chunk.slice(i, i + PIECE_LENGTH)
        : chunk.subarray(i, i + PIECE_LENGTH);
    }
  }
}
