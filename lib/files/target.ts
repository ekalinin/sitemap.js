import { byteLength } from '../xml/format.js';
import type { Target } from './types.js';

/** Takes the files of one run. */
export interface Files {
  /** Stores one file. The name is asked for once the content is complete. */
  add(xml: AsyncIterable<string>, nameOf: () => string): Promise<void>;
  /** Puts the files in place, and returns what the caller gets as `files`. */
  finish(): Promise<string[]>;
  /** Removes what is left of a run, whether or not it finished. */
  clean(): Promise<void>;
}

const GZIP_CHUNK_LENGTH = 65_536;

async function* encoded(
  xml: AsyncIterable<string>,
  least = 0
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  let text = '';
  for await (const chunk of xml) {
    text += chunk;
    if (text.length < least) continue;
    yield encoder.encode(text);
    text = '';
  }
  if (text) yield encoder.encode(text);
}

export function bytesOf(
  xml: AsyncIterable<string>,
  gzip: boolean
): AsyncIterable<Uint8Array<ArrayBuffer>> {
  if (!gzip) return encoded(xml);
  // A larger chunk, because each one takes a turn on another thread
  const chunks = encoded(xml, GZIP_CHUNK_LENGTH);
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      const { done, value } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    async cancel() {
      await chunks.return(undefined);
    },
  }).pipeThrough(new CompressionStream('gzip'));
}

async function join(
  chunks: AsyncIterable<Uint8Array<ArrayBuffer>>
): Promise<Uint8Array<ArrayBuffer>> {
  const list: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  for await (const chunk of chunks) {
    list.push(chunk);
    length += chunk.length;
  }
  const all = new Uint8Array(length);
  let position = 0;
  for (const chunk of list) {
    all.set(chunk, position);
    position += chunk.length;
  }
  return all;
}

/** Makes one buffer of the right size, because the garbage of a second one doubles the memory of a run. */
async function encodedAtOnce(
  xml: AsyncIterable<string>
): Promise<Uint8Array<ArrayBuffer>> {
  const list: string[] = [];
  let length = 0;
  for await (const chunk of xml) {
    list.push(chunk);
    length += byteLength(chunk);
  }
  const encoder = new TextEncoder();
  const all = new Uint8Array(length);
  let position = 0;
  for (const chunk of list) {
    position += encoder.encodeInto(chunk, all.subarray(position)).written;
  }
  return all;
}

export interface FileOptions {
  gzip?: boolean | undefined;
  signal?: AbortSignal | undefined;
}

export async function filesFor(
  { dir, write }: Target,
  { gzip = false, signal }: FileOptions
): Promise<Files> {
  if ((dir === undefined) === (write === undefined)) {
    throw new TypeError('Pass either dir or write');
  }
  if (write === undefined) {
    if (typeof dir !== 'string' || dir === '') {
      throw new TypeError('dir must be the path of a folder');
    }
    const { folderFiles } = await import('./folder.js');
    return folderFiles(dir, gzip);
  }
  if (typeof write !== 'function') {
    throw new TypeError('write must be a function');
  }
  const contentType = gzip ? 'application/gzip' : 'application/xml';
  const names: string[] = [];
  return {
    async add(xml, nameOf) {
      const content = gzip
        ? await join(bytesOf(xml, gzip))
        : await encodedAtOnce(xml);
      const name = nameOf();
      signal?.throwIfAborted();
      await write(name, content, { contentType });
      names.push(name);
    },
    finish: async () => names,
    clean: async () => undefined,
  };
}
