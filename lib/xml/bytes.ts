const encoder = new TextEncoder();
// eslint-disable-next-line no-control-regex
const NOT_ASCII = /[^\u0000-\u007F]/;

export const byteLength = (text: string): number =>
  NOT_ASCII.test(text) ? encoder.encode(text).length : text.length;

/** Makes one buffer of the right size, because the garbage of a second one doubles the memory of a run. */
export async function encodedAtOnce(
  chunks: AsyncIterable<string>
): Promise<Uint8Array<ArrayBuffer>> {
  const list: string[] = [];
  let length = 0;
  for await (const chunk of chunks) {
    list.push(chunk);
    length += byteLength(chunk);
  }
  const all = new Uint8Array(length);
  let position = 0;
  for (const chunk of list) {
    position += encoder.encodeInto(chunk, all.subarray(position)).written;
  }
  return all;
}
