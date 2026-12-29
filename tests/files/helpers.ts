import { mkdtempSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';

export const hostname = 'https://example.com';

export function temporaryFolder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'sitemap-files-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export function* paths(count: number, failAt?: number): Generator<string> {
  for (let i = 1; i <= count; i++) {
    if (i === failAt) throw new Error('db lost');
    yield `/p/${i}`;
  }
}

export const locs = (xml: string): string[] =>
  [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(([, loc]) => loc);

export type Upload = (
  name: string,
  content: Uint8Array<ArrayBuffer>,
  info: { contentType: string }
) => Promise<void>;

/** An object store in memory. */
export function bucket(): {
  files: Map<string, Buffer>;
  types: Set<string>;
  text: (name: string) => string;
  write: Upload;
} {
  const files = new Map<string, Buffer>();
  const types = new Set<string>();
  return {
    files,
    types,
    text: (name) => String(files.get(name)),
    write: async (name, content, { contentType }) => {
      files.set(name, Buffer.from(content));
      types.add(contentType);
    },
  };
}

export async function folder(dir: string): Promise<Map<string, Buffer>> {
  const names = (await readdir(dir)).sort();
  return new Map(
    await Promise.all(
      names.map(async (name): Promise<[string, Buffer]> => [
        name,
        await readFile(join(dir, name)),
      ])
    )
  );
}

export function signalled(): { promise: Promise<void>; send: () => void } {
  let send = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    send = resolve;
  });
  return { promise, send };
}
