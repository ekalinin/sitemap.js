import {
  mkdir,
  mkdtemp,
  open,
  rename,
  rm,
  stat,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { bytesOf, type Files } from './target.js';

const COMPARE_LENGTH = 65_536;

async function isSame(a: string, b: string): Promise<boolean> {
  const [one, other] = await Promise.all(
    [a, b].map((path) => stat(path).catch(() => undefined))
  );
  if (!one?.isFile() || !other?.isFile() || one.size !== other.size) {
    return false;
  }
  await using left = await open(a);
  await using right = await open(b);
  const buffers = [
    Buffer.allocUnsafe(COMPARE_LENGTH),
    Buffer.allocUnsafe(COMPARE_LENGTH),
  ];
  for (let position = 0; position < one.size;) {
    const [mine, theirs] = await Promise.all(
      [left, right].map((file, i) =>
        file.read(buffers[i], 0, COMPARE_LENGTH, position)
      )
    );
    const length = Math.min(mine.bytesRead, theirs.bytesRead);
    if (
      length === 0 ||
      !buffers[0].subarray(0, length).equals(buffers[1].subarray(0, length))
    ) {
      return false;
    }
    position += length;
  }
  return true;
}

/** Names that some file systems take for the same file, such as those of macOS and Windows. */
function twinsIn(names: Iterable<string>): [string, string][] {
  const seen = new Map<string, string>();
  const twins: [string, string][] = [];
  for (const name of new Set(names)) {
    const lower = name.toLowerCase();
    const twin = seen.get(lower);
    if (twin === undefined) seen.set(lower, name);
    else twins.push([twin, name]);
  }
  return twins;
}

const twinError = (dir: string, [one, other]: [string, string]): TypeError =>
  new TypeError(
    `${dir} can't hold both ${one} and ${other}, because its file system ignores case. Use names and keys that differ in more than case`
  );

async function isOneFile(
  dir: string,
  names: [string, string]
): Promise<boolean> {
  const [one, other] = await Promise.all(
    names.map((name) =>
      stat(join(dir, name), { bigint: true }).catch(() => undefined)
    )
  );
  return one !== undefined && one.ino === other?.ino && one.dev === other.dev;
}

/** Fails if jobs wrote two files in `dir` and one replaced the other. */
export async function checkStored(
  dir: string,
  names: Iterable<string>
): Promise<void> {
  for (const twins of twinsIn(names)) {
    if (await isOneFile(dir, twins)) throw twinError(dir, twins);
  }
}

/** Files that wait in a hidden folder until all of them are complete. */
export function folderFiles(path: string, gzip: boolean): Files {
  const dir = resolve(path);
  const waiting: { from: string; name: string }[] = [];
  let opening: Promise<string> | undefined;
  let current: FileHandle | undefined;
  let isClean = false;

  const makeStaging = async (): Promise<string> => {
    await mkdir(dir, { recursive: true });
    // Inside dir, so that moving a file out is a rename on one filesystem
    return mkdtemp(join(dir, '.sitemap-'));
  };

  return {
    async add(xml, nameOf) {
      if (isClean) throw new Error('This run is over');
      const from = join(
        await (opening ??= makeStaging()),
        String(waiting.length)
      );
      const file = await open(from, 'w');
      current = file;
      try {
        for await (const chunk of bytesOf(xml, gzip)) {
          await file.appendFile(chunk);
        }
      } finally {
        await file.close();
      }
      waiting.push({ from, name: nameOf() });
    },
    async finish() {
      const files: string[] = [];
      const [twins] = twinsIn(waiting.map(({ name }) => name));
      if (twins && opening) {
        const staging = await opening;
        await writeFile(join(staging, twins[0]), '');
        if (await isOneFile(staging, twins)) throw twinError(dir, twins);
      }
      for (const { from, name } of waiting) {
        const to = join(dir, name);
        if (!(await isSame(from, to))) await rename(from, to);
        files.push(to);
      }
      return files;
    },
    async clean() {
      isClean = true;
      const staging = await opening?.catch(() => undefined);
      // Still open if the run was stopped while it waited for its source
      await current?.close();
      if (staging === undefined) return;
      await rm(staging, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}
