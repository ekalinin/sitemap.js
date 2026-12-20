import { existsSync, rmSync } from 'node:fs';
import { mkdtemp, open, rm, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { DEFAULT_GENERATION_TIMEOUT } from './constants.js';
import { resolveLogger } from './logger.js';
import { checkSplitOptions, writeSitemapFiles } from './sitemap-write.js';
import { ErrorLevel } from './types.js';
import type { ServeSitemapOptions, SitemapHandler } from './types.js';
import { validateSeconds } from './validation.js';

/** Most seconds to wait before trying again after a refresh fails */
const MAX_RETRY_DELAY = 60;

/** The longest delay a Node.js timer takes, in milliseconds */
const MAX_TIMER_DELAY = 2 ** 31 - 1;

/** How many copies to look in when something else deletes the files */
const MAX_OPEN_ATTEMPTS = 3;

const ACCEPTS_GZIP = /\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/i;

const CLIENT_LEFT = new Set<string | undefined>([
  'ERR_STREAM_PREMATURE_CLOSE',
  'ECONNRESET',
  'EPIPE',
]);

/** Temporary folders to delete when the process exits */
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

/** One complete generated sitemap on disk */
interface Copy {
  dir: string;
  /** The gzipped files in `dir` */
  names: Set<string>;
  /** When to replace it, in milliseconds since the epoch */
  expires: number;
}

/**
 * Returns a request handler that serves a sitemap at `/sitemap.xml`. If the
 * entries don't fit in one file, that address serves an index, and the handler
 * serves the sitemaps it lists too.
 *
 * The first request generates the sitemap into a temporary folder, and later
 * requests read that copy. Once the copy is older than `maxAge`, the next
 * request starts a refresh in the background. If a refresh fails, the handler
 * logs the error and keeps serving the last good copy.
 *
 * @example
 * ```typescript
 * app.use(
 *   serveSitemap({
 *     hostname: 'https://example.com',
 *     entries: () => db.products.find(),
 *   })
 * );
 * ```
 *
 * @throws {TypeError} If `entries` can be read only once
 * @throws {RangeError} If `maxAge` or `timeout` isn't a valid number of seconds
 */
export function serveSitemap(options: ServeSitemapOptions): SitemapHandler {
  const {
    entries,
    maxAge = 3600,
    timeout = DEFAULT_GENERATION_TIMEOUT,
  } = options;
  if (typeof entries !== 'function' && !Array.isArray(entries)) {
    throw new TypeError(
      'serveSitemap() reads entries again on every refresh, so entries must be an array or a function that returns them'
    );
  }
  validateSeconds(maxAge, 'maxAge', 0);
  validateSeconds(timeout, 'timeout', 0.001);
  const basePath = checkSplitOptions(options).baseURL.pathname;
  // `level` is about invalid entries, so it doesn't silence failures
  const logger = resolveLogger(ErrorLevel.WARN, options.logger);

  let root: string | undefined;
  let generation = 0;
  let current: Copy | undefined;
  // Kept for one more refresh, for clients that still use its index
  let previous: Copy | undefined;
  let running: Promise<Copy> | undefined;

  const generate = async (canRestart = true): Promise<Copy> => {
    root ??= await makeTemporaryFolder();
    const dir = join(root, String(generation++));
    // Without a limit, a source that never answers would block every refresh
    const signal = AbortSignal.timeout(
      Math.min(Math.ceil(timeout * 1000), MAX_TIMER_DELAY)
    );
    let names: string[];
    try {
      ({ names } = await writeSitemapFiles(
        { ...options, dir, gzip: true, signal },
        '.xml'
      ));
    } catch (err) {
      const deleted = !existsSync(dir);
      await rm(dir, { recursive: true, force: true });
      if (deleted && canRestart) {
        // Something else, such as a system cleanup, deleted the folder
        root = undefined;
        return generate(false);
      }
      throw err;
    }
    const old = previous;
    previous = current;
    const copy = {
      dir,
      names: new Set(names),
      expires: Date.now() + maxAge * 1000,
    };
    current = copy;
    if (old) {
      // Not awaited: until this run settles, no other run can replace its copy
      void rm(old.dir, { recursive: true, force: true }).catch((err) =>
        logger('warn', 'Deleting an old sitemap copy failed:', err)
      );
    }
    return copy;
  };
  // Simultaneous requests share one run
  const refresh = (): Promise<Copy> =>
    (running ??= generate().finally(() => {
      running = undefined;
    }));

  const getCopy = async (): Promise<Copy> => {
    const copy = current;
    if (!copy) {
      return refresh();
    }
    if (Date.now() >= copy.expires && !running) {
      refresh().catch((err) => {
        copy.expires = Date.now() + Math.min(maxAge, MAX_RETRY_DELAY) * 1000;
        logger('error', 'Sitemap refresh failed, serving the last copy:', err);
      });
    }
    return copy;
  };

  /** Opens a file of the current copy, or returns undefined if it has none */
  const openFile = async (name: string): Promise<FileHandle | undefined> => {
    for (let attempt = 1; ; attempt++) {
      const copy = await getCopy();
      // A client may still follow an index from before the last refresh
      const source = [copy, previous].find((c) => c?.names.has(name));
      if (!source) {
        return undefined;
      }
      try {
        return await open(join(source.dir, name));
      } catch (err) {
        if (
          (err as NodeJS.ErrnoException).code !== 'ENOENT' ||
          attempt === MAX_OPEN_ATTEMPTS
        ) {
          throw err;
        }
      }
      // A refresh replaced this copy, or something else deleted the file
      source.names.delete(name);
      if (current === source) {
        current = undefined;
        root = undefined;
      }
    }
  };

  return async (req, res, next) => {
    const notFound = (): void => {
      if (next) {
        next();
        return;
      }
      res.statusCode = 404;
      res.end();
    };

    // Express removes the path that the handler is mounted on from req.url
    const { originalUrl = req.url ?? '' } = req as { originalUrl?: string };
    const path = originalUrl.split('?', 1)[0];
    const name = path.startsWith(basePath) ? path.slice(basePath.length) : '';
    if (
      !/^sitemap(?:-\d+)?\.xml$/.test(name) ||
      (req.method !== 'GET' && req.method !== 'HEAD')
    ) {
      notFound();
      return;
    }

    let file: FileHandle | undefined;
    try {
      // Before setting headers, so that an error response doesn't carry them
      file = await openFile(`${name}.gz`);
      if (!file) {
        notFound();
        return;
      }
      if (res.destroyed) {
        return;
      }
      const gzip = ACCEPTS_GZIP.test(String(req.headers['accept-encoding']));
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', `public, max-age=${Math.round(maxAge)}`);
      res.appendHeader('Vary', 'Accept-Encoding');
      if (gzip) {
        res.setHeader('Content-Encoding', 'gzip');
      }
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const content = file.createReadStream();
      await (gzip
        ? pipeline(content, res)
        : pipeline(content, createGunzip(), res));
    } catch (err) {
      if (res.destroyed || res.headersSent) {
        // Too late to send a status. A client that left is not an error.
        if (!CLIENT_LEFT.has((err as NodeJS.ErrnoException).code)) {
          logger('error', 'Sending the sitemap failed:', err);
        }
        return;
      }
      if (next) {
        next(err);
        return;
      }
      logger('error', 'Sitemap generation failed:', err);
      res.statusCode = 500;
      res.end();
    } finally {
      await file?.close();
    }
  };
}
