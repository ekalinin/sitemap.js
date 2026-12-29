import { Console } from 'node:console';
import { once } from 'node:events';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { writeSite, writeSiteIndex } from '../files/write-site.js';
import { nodeHandler } from '../site/node-handler.js';
import type { Site } from '../site/types.js';
import type { Command } from './commands.js';
import { bytesOfFile } from './input.js';
import { print, sayNextStep, Stop, systemError } from './output.js';

type Asked<Run extends Command['run']> = Extract<Command, { run: Run }>;

/** Where this package is, which tells its own errors from those of a config. */
const PACKAGE = new URL('../../', import.meta.url).href;
/** What `build --part` prints, without the folder. */
const SITEMAP_FILE = /^sitemap-.+\.xml$/;

/** How Node.js reports a module in a package with "type": "commonjs". */
const NOT_A_MODULE = /import statement outside a module|token 'export'/;

const isSite = (value: unknown): value is Site => {
  const { fetch, sitemaps, index } = Object(value) as Partial<Site>;
  return [fetch, sitemaps, index].every((part) => typeof part === 'function');
};

/** This package's errors say enough. An error in the config keeps its stack, to show where it is. */
function explained(error: unknown, status: 1 | 2): unknown {
  if (!(error instanceof TypeError || error instanceof RangeError)) {
    return error;
  }
  const thrower = /^ {4}at .*$/m.exec(error.stack ?? '')?.[0];
  return thrower?.includes(PACKAGE) ? new Stop(error.message, status) : error;
}

async function siteOf(config: string): Promise<Site> {
  const path = resolve(config);
  const found = await stat(path).catch((error: unknown) => {
    const known = systemError(error, config);
    throw known instanceof Stop
      ? new Stop(`${known.reason}. For another config, use --config`, 2)
      : known;
  });
  if (found.isDirectory()) throw new Stop(`${config}: Is a directory`, 2);
  // Standard output is for the list of files, and many configs print something
  Object.assign(console, new Console(process.stderr));
  let site: unknown;
  try {
    ({ default: site } = (await import(pathToFileURL(path).href)) as {
      default?: unknown;
    });
  } catch (error) {
    if (
      error instanceof SyntaxError &&
      NOT_A_MODULE.test(error.message) &&
      error.stack?.startsWith(path)
    ) {
      throw new Stop(
        `${config} is a module, but its package.json has "type": "commonjs", which npm init sets. Change it to "module", or end the name of the file in .mts and use --config`,
        2
      );
    }
    throw explained(error, 2);
  }
  if (!isSite(site)) {
    throw new Stop(
      `${config} must have a site as its default export, such as: export default defineSitemap({ … })`,
      2
    );
  }
  return site;
}

const printFiles = (out: string, files: string[]): Promise<void> =>
  print(files.map((file) => `${join(out, basename(file))}\n`).join(''));

export async function build({ config, out, part }: Asked<'build'>): Promise<0> {
  const site = await siteOf(config);
  const { files } = await writeSite(site, {
    dir: out,
    ...(part !== undefined && { part }),
  }).catch((error: unknown) => {
    throw explained(error, 1);
  });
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
      const name = line.replace(/^.*[/\\]/, '');
      if (!SITEMAP_FILE.test(name)) {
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
  const site = await siteOf(config);
  const { files } = await writeSiteIndex(site, {
    dir: out,
    files: names,
  }).catch((error: unknown) => {
    throw explained(error, 1);
  });
  await printFiles(out, files);
  sayNextStep(site.submission, "your site's robots.txt");
  return 0;
}

/** Returns once the server listens, and the server keeps the command running. */
export async function serve({ config, port }: Asked<'serve'>): Promise<0> {
  const site = await siteOf(config);
  const handle = nodeHandler(site);
  const server = createServer((req, res) => void handle(req, res));
  try {
    // Only for this computer, because a config may show pages that aren't public yet
    server.listen(port, 'localhost');
    await once(server, 'listening');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== 'EADDRINUSE') throw error;
    throw new Stop(
      `Port ${port} is already in use. For another, use --port`,
      2
    );
  }
  const { port: open } = server.address() as AddressInfo;
  const { pathname } = new URL(site.submission.url);
  await print(`http://localhost:${open}${pathname}\n`);
  return 0;
}
