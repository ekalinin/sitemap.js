import type { Source } from './types.js';

type Chunk = string | Uint8Array;

// The reader keeps the entries of one piece in memory
const PIECE_LENGTH = 65_536;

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
  const chunks = chunksOf(source);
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
    yield* isGzip(first) ? gunzip(all) : all;
  } finally {
    await chunks.return(undefined);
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
