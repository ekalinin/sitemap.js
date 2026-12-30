import { once } from 'node:events';
import { realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { basename, extname, join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
import { writeSite, writeSiteIndex } from '../files/write-site.js';
import { nodeHandler } from '../site/node-handler.js';
import type { Site } from '../site/types.js';
import { isUsageError } from '../xml/usage-error.js';
import type { Command } from './commands.js';
import { bytesOfFile } from './input.js';
import {
  keepOutput,
  print,
  say,
  sayNextStep,
  Stop,
  systemError,
} from './output.js';

type Asked<Run extends Command['run']> = Extract<Command, { run: Run }>;

const REFUSED: Record<string, string> = {
  EADDRINUSE: 'already in use',
  EACCES: 'not allowed',
};
/** One file that `build --part` printed. */
const PRINTED = /^(?:.*[/\\])?(sitemap-[\w-]+(?:\.[\w-]+)?\.xml)$/;
const EVERY_FILE = /sitemap-[\w-]+(?:\.[\w-]+)?\.xml/g;

/** How Node.js reports a module that it takes for CommonJS. */
const NOT_A_MODULE = /import statement outside a module|token 'export'/;

const isSite = (value: unknown): value is Site => {
  const { fetch, sitemaps, index } = Object(value) as Partial<Site>;
  return [fetch, sitemaps, index].every((part) => typeof part === 'function');
};

/** Where the errors of this package come from: this copy of it, and the one that the config imports. */
function homesOf(path: string): string[] {
  const homes = [new URL('../../', import.meta.url).href];
  try {
    const entry = createRequire(path).resolve('sitemap/site');
    homes.push(new URL('../../', pathToFileURL(entry)).href);
  } catch {
    // It imports the package in some other way
  }
  return homes;
}

/** Runs what a config describes, and turns what goes wrong into an error for the user. */
class Config {
  private readonly path: string;
  /** Fires if the config breaks or stalls outside of a call that could tell. */
  private readonly broken = new AbortController();

  constructor(private readonly name: string) {
    this.path = resolve(name);
  }

  /** Loads the site. */
  async load(): Promise<Site> {
    const { name } = this;
    const path = await realpath(this.path).catch((error: unknown) => {
      const known = systemError(error, name);
      throw known instanceof Stop
        ? new Stop(`${known.reason}. For another config, use --config`, 2)
        : known;
    });
    if ((await stat(path)).isDirectory()) {
      throw new Stop(`${name}: Is a directory`, 2);
    }
    keepOutput();
    const { broken } = this;
    // Also gets the promises that nobody handles
    process.on('uncaughtException', (error) => broken.abort(error));
    // Nothing is left that could go on
    process.once('beforeExit', () =>
      broken.abort(
        new Stop(`${name} waits for something that never answers`, 2)
      )
    );
    const { default: found } = await this.run(2, (signal) =>
      Promise.race([
        import(pathToFileURL(this.path).href) as Promise<{ default?: unknown }>,
        once(signal, 'abort').then(() => Promise.reject(signal.reason)),
      ]).catch((error: unknown) => {
        throw this.isNoModule(error, path) ? this.moduleHint() : error;
      })
    );
    // TypeScript puts the default export of CommonJS one level down
    const site = isSite(found)
      ? found
      : (Object(found) as { default?: unknown }).default;
    if (isSite(site)) return site;
    throw new Stop(
      `${name} must have a site as its default export, such as: export default defineSitemap({ … })`,
      2
    );
  }

  /** `status` is for an error that this package throws. An error of the config keeps its stack, to show where it is. */
  async run<T>(
    status: 1 | 2,
    work: (signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    try {
      return await work(this.broken.signal);
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof RangeError)) {
        throw error;
      }
      const thrower = /^ {4}at .*$/m.exec(error.stack ?? '')?.[0];
      const isOurs = homesOf(this.path).some((home) => thrower?.includes(home));
      throw isOurs
        ? new Stop(error.message, isUsageError(error) ? 2 : status)
        : error;
    }
  }

  /** For a server, which has no work that could fail. */
  onBroken(stop: (reason: unknown) => void): void {
    const { signal } = this.broken;
    signal.addEventListener('abort', () => stop(signal.reason));
  }

  private isNoModule(error: unknown, path: string): boolean {
    return (
      error instanceof SyntaxError &&
      NOT_A_MODULE.test(error.message) &&
      [path, this.path].some((start) => error.stack?.startsWith(start))
    );
  }

  private moduleHint(): Stop {
    const extension = extname(this.path);
    const reason = extension.startsWith('.c')
      ? `${extension} means CommonJS. End the name of the file in .mts`
      : 'its package.json has "type": "commonjs", which npm init sets. Change it to "module", or end the name of the file in .mts';
    return new Stop(
      `${this.name} is a module, but ${reason} and use --config`,
      2
    );
  }
}

const printFiles = (out: string, files: string[]): Promise<void> =>
  print(files.map((file) => `${join(out, basename(file))}\n`).join(''));

export async function build({ config, out, part }: Asked<'build'>): Promise<0> {
  const loaded = new Config(config);
  const site = await loaded.load();
  const { files } = await loaded.run(1, (signal) =>
    writeSite(site, { dir: out, signal, ...(part !== undefined && { part }) })
  );
  await printFiles(out, files);
  if (part === undefined)
    sayNextStep(site.submission, "your site's robots.txt");
  return 0;
}

/** The names in the lists that the parts printed. */
async function namesIn(files: string[]): Promise<string[]> {
  const names: string[] = [];
  for (const file of files) {
    const lines = (await text(bytesOfFile(file))).split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
      if (line === '') continue;
      const name = PRINTED.exec(line)?.[1];
      // More than one, if a shell or `cat` joined the lines
      if (name === undefined || line.match(EVERY_FILE)?.length !== 1) {
        throw new Stop(
          `"${line}" is not a sitemap that build --part printed`,
          1,
          { file, line: i + 1 }
        );
      }
      names.push(name);
    }
  }
  return names;
}

export async function finish({
  config,
  out,
  files: lists,
}: Asked<'finish'>): Promise<0> {
  const names = await namesIn(lists);
  const loaded = new Config(config);
  const site = await loaded.load();
  const { files } = await loaded.run(1, (signal) =>
    writeSiteIndex(site, { dir: out, files: names, signal })
  );
  await printFiles(out, files);
  sayNextStep(site.submission, "your site's robots.txt");
  return 0;
}

/** Returns once the server listens, and the server keeps the command running. */
export async function serve({ config, port }: Asked<'serve'>): Promise<0> {
  const loaded = new Config(config);
  const site = await loaded.load();
  loaded.onBroken((reason) => {
    say(`sitemap: ${inspect(reason)}`);
    process.exit(2);
  });
  const handle = nodeHandler(site);
  const server = createServer((req, res) => void handle(req, res));
  try {
    // Only for this computer, because a config may show pages that aren't public yet
    server.listen(port, 'localhost');
    await once(server, 'listening');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    const reason = code && REFUSED[code];
    if (!reason) throw error;
    throw new Stop(`Port ${port} is ${reason}. For another, use --port`, 2);
  }
  const { port: open } = server.address() as AddressInfo;
  const { pathname } = new URL(site.submission.url);
  await print(`http://localhost:${open}${pathname}\n`);
  return 0;
}
