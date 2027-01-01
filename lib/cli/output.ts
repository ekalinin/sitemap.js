import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  chmod,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { Submission } from '../xml/types.js';

/** A file, `-` or a web address, and a line in it. */
export interface Place {
  file: string;
  line?: number;
}
export const at = ({ file, line }: Place): string =>
  line === undefined ? file : `${file}:${line}`;

/** Ends the command. 1 means a problem in the data, and 2 that it couldn't run. */
export class Stop extends Error {
  constructor(
    readonly reason: string,
    readonly status: 1 | 2,
    readonly place?: Place
  ) {
    super(place ? `${at(place)}: ${reason}` : reason);
  }
}

const REASONS: Record<string, string> = {
  ENOENT: 'No such file or directory',
  EISDIR: 'Is a directory',
  ENOTDIR: 'Not a directory',
  EACCES: 'Permission denied',
};

/** Says what the system refused, as other commands do. */
export function systemError(error: unknown, path?: string): unknown {
  const { code, syscall, message } = Object(error) as NodeJS.ErrnoException;
  if (code === undefined || syscall === undefined) return error;
  const name = path ?? (error as NodeJS.ErrnoException).path;
  const reason = REASONS[code] ?? message;
  return new Stop(name === undefined ? reason : `${name}: ${reason}`, 2);
}

/** Words for people. Data goes to standard output. */
export const say = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

let write: typeof process.stdout.write | undefined;

export async function print(data: string | Uint8Array): Promise<void> {
  const isRoom = write ? write(data) : process.stdout.write(data);
  if (!isRoom) await once(process.stdout, 'drain');
}

/** Sends what others write to standard output, such as a config, to standard error. `print()` still writes there. */
export function keepOutput(): void {
  const { stdout, stderr } = process;
  write ??= stdout.write.bind(stdout);
  stdout.write = stderr.write.bind(stderr);
}

/** Ends the command once everything is printed, also if something else still runs. */
export async function leave(): Promise<never> {
  const { stdout, stderr } = process;
  for (const flush of [
    write ?? stdout.write.bind(stdout),
    stderr.write.bind(stderr),
  ]) {
    await new Promise<void>((resolve) => flush('', () => resolve()));
  }
  process.exit();
}

/** Says what is left to do before a search engine accepts the sitemaps. */
export function sayNextStep(
  { needs, robotsTxt, url }: Submission,
  robotsUrl: string
): void {
  if (needs === 'robots.txt') {
    say(`To finish, add this line to ${robotsUrl}: ${robotsTxt}`);
  } else if (needs === 'search-console') {
    say(
      `These sitemaps cover only pages under ${new URL('.', url).href}. For the rest of the site, submit ${url} in Search Console`
    );
  }
}

/** Replaces a file in one step, so that nobody reads half of it. Leaves it alone if it has the same content. */
export async function save(path: string, content: Buffer): Promise<void> {
  const target = await realpath(path).catch(() => path);
  const old = await stat(target).catch(() => undefined);
  if (old?.isDirectory()) throw new Stop(`${path}: Is a directory`, 2);
  try {
    if (old && !old.isFile()) {
      // Such as a named pipe, which can't be replaced
      await writeFile(target, content);
      return;
    }
    if (old?.size === content.length && content.equals(await readFile(target)))
      return;
    await mkdir(dirname(target), { recursive: true });
    const waiting = join(
      dirname(target),
      `.${basename(target)}.${randomUUID()}`
    );
    try {
      await writeFile(waiting, content, { flag: 'wx' });
      if (old) await chmod(waiting, old.mode);
      await rename(waiting, target);
    } finally {
      await rm(waiting, { force: true });
    }
  } catch (error) {
    throw systemError(error, path);
  }
}
