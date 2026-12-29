import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { mkdtemp, open, rm, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createGunzip, gunzip } from 'node:zlib';
import { weakTag } from '../site/etag.js';
import type { NodeResponse } from '../site/types.js';
import { writeFiles } from './run.js';
import type { Files } from './target.js';

const MAX_RETRY_DELAY = 60;
const MAX_TIMER_DELAY = 2 ** 31 - 1;
const MAX_OPEN_ATTEMPTS = 3;
const HASH_LENGTH = 32;

const gunzipped = promisify(gunzip);

const CLIENT_LEFT = new Set<string | undefined>([
  'ERR_STREAM_PREMATURE_CLOSE',
  'ECONNRESET',
  'EPIPE',
]);

const foldersToDelete = new Set<string>();

async function makeTemporaryFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'sitemap-'));
  if (foldersToDelete.size === 0) {
    process.once('exit', () => {
      for (const path of foldersToDelete) {
        rmSync(path, { recursive: true, force: true });
      }
    });
  }
  foldersToDelete.add(folder);
  return folder;
}

/** Adds the files to `files`, and the tag of each one's XML to `tags`. */
function tagging(files: Files, tags: Map<string, string>): Files {
  return {
    ...files,
    async add(xml, nameOf) {
      const hash = createHash('sha256');
      let name = '';
      await files.add(
        (async function* () {
          for await (const chunk of xml) {
            hash.update(chunk);
            yield chunk;
          }
        })(),
        () => (name = nameOf())
      );
      tags.set(name, weakTag(hash.digest('hex').slice(0, HASH_LENGTH)));
    },
  };
}

interface Copy {
  dir: string;
  /** The name of each file, and the tag of its XML. */
  tags: Map<string, string>;
  expires: number;
  /** Later than `expires` after a refresh that failed. */
  refreshAt: number;
}

/** A sitemap that waits on disk, gzipped. */
export interface OpenFile {
  file: FileHandle;
  tag: string;
  /** Whole seconds until it expires. */
  maxAge: number;
}

export interface CopiesOptions {
  /** Starts one run. `stop` closes its source. */
  write: (signal: AbortSignal) => {
    writeTo: (files: Files) => Promise<unknown>;
    stop: () => void;
  };
  maxAge: number;
  timeout: number;
  onRefreshError: (error: unknown) => void;
}

/** The last copy of a set of sitemaps, and the one before it, which a crawler may still be reading. */
export class Copies {
  private root: string | undefined;
  private runs = 0;
  private current: Copy | undefined;
  private previous: Copy | undefined;
  private running: Promise<Copy> | undefined;

  constructor(private readonly options: CopiesOptions) {}

  async open(name: string): Promise<OpenFile | undefined> {
    for (let attempt = 1; ; attempt++) {
      const copy = await this.latest();
      const source = [copy, this.previous].find((one) => one?.tags.has(name));
      const tag = source?.tags.get(name);
      if (!source || tag === undefined) return undefined;
      try {
        const file = await open(join(source.dir, name));
        const left =
          source === copy ? Math.floor((copy.expires - Date.now()) / 1000) : 0;
        return { file, tag, maxAge: Math.max(0, left) };
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (code !== 'ENOENT' || attempt === MAX_OPEN_ATTEMPTS) throw error;
      }
      // Something cleaned the temporary folder
      source.tags.delete(name);
      if (this.current === source) {
        this.current = undefined;
        this.root = undefined;
      }
    }
  }

  private async latest(): Promise<Copy> {
    const copy = this.current;
    if (!copy) return this.refresh();
    if (Date.now() >= copy.refreshAt && !this.running) {
      const { maxAge, onRefreshError } = this.options;
      this.refresh()
        .catch((error) => {
          copy.refreshAt =
            Date.now() + Math.min(maxAge, MAX_RETRY_DELAY) * 1000;
          return onRefreshError(error);
        })
        // The callback failed, and that must not stop the server
        .catch(console.error);
    }
    return copy;
  }

  private refresh(): Promise<Copy> {
    return (this.running ??= this.generate().finally(() => {
      this.running = undefined;
    }));
  }

  private async generate(canRestart = true): Promise<Copy> {
    const { write, maxAge, timeout } = this.options;
    this.root ??= await makeTemporaryFolder();
    const dir = join(this.root, String(this.runs++));
    const signal = AbortSignal.timeout(
      Math.min(Math.ceil(timeout * 1000), MAX_TIMER_DELAY)
    );
    const tags = new Map<string, string>();
    const { writeTo, stop } = write(signal);
    try {
      await writeFiles(
        { dir },
        { gzip: true, signal },
        (files) => writeTo(tagging(files, tags)),
        stop
      );
    } catch (error) {
      const isDeleted = !existsSync(this.root);
      await rm(dir, { recursive: true, force: true });
      if (isDeleted && canRestart) {
        this.root = undefined;
        return this.generate(false);
      }
      throw error;
    }
    const old = this.previous;
    this.previous = this.current;
    const expires = Date.now() + maxAge * 1000;
    this.current = { dir, tags, expires, refreshAt: expires };
    if (old) {
      // What is left goes when the process exits
      void rm(old.dir, { recursive: true, force: true }).catch(() => undefined);
    }
    return this.current;
  }
}

const isStream = (
  res: NodeResponse
): res is NodeResponse & NodeJS.WritableStream =>
  'write' in res && 'on' in res && typeof res.write === 'function';

/** Sends a gzipped file as it is, or unzipped. */
export async function send(
  file: FileHandle,
  isGzip: boolean,
  res: NodeResponse
): Promise<void> {
  if (!isStream(res)) {
    const data = await file.readFile();
    res.end(new Uint8Array(isGzip ? data : await gunzipped(data)));
    return;
  }
  const content = file.createReadStream();
  try {
    await (isGzip
      ? pipeline(content, res)
      : pipeline(content, createGunzip(), res));
  } catch (error) {
    if (!CLIENT_LEFT.has((error as NodeJS.ErrnoException).code)) throw error;
  }
}
