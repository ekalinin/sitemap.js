import { createReadStream, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { resolveLogger } from './logger.js';
import { checkSplitOptions, writeSitemapFiles } from './sitemap-write.js';
import { ErrorLevel } from './types.js';
import type { ServeSitemapOptions, SitemapHandler } from './types.js';

/** Most seconds to wait before trying again after a refresh fails */
const MAX_RETRY_DELAY = 60;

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
 */
export function serveSitemap(options: ServeSitemapOptions): SitemapHandler {
  const { entries, maxAge = 3600 } = options;
  if (typeof entries !== 'function' && !Array.isArray(entries)) {
    throw new TypeError(
      'serveSitemap() reads entries again on every refresh, so entries must be an array or a function that returns them'
    );
  }
  const basePath = checkSplitOptions(options).baseURL.pathname;
  const logger = resolveLogger(
    options.level ?? ErrorLevel.WARN,
    options.logger
  );

  let root: string | undefined;
  let generation = 0;
  let current: Copy | undefined;
  // Kept for one more refresh, for a response that is about to open its file
  let previous: Copy | undefined;
  let running: Promise<Copy> | undefined;

  const generate = async (): Promise<Copy> => {
    root ??= await makeTemporaryFolder();
    const dir = join(root, String(generation++));
    try {
      const { names } = await writeSitemapFiles(
        { ...options, dir, gzip: true, signal: undefined },
        '.xml'
      );
      if (previous) {
        await rm(previous.dir, { recursive: true, force: true });
      }
      previous = current;
      current = {
        dir,
        names: new Set(names),
        expires: Date.now() + maxAge * 1000,
      };
      return current;
    } catch (err) {
      await rm(dir, { recursive: true, force: true });
      throw err;
    }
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

  return async (req, res, next) => {
    const notFound = (): void => {
      if (next) {
        next();
        return;
      }
      res.statusCode = 404;
      res.end();
    };

    let path = (req.url ?? '').split('?', 1)[0];
    // Express removes the path that the handler is mounted on
    path = path.startsWith(basePath) ? path.slice(basePath.length) : path;
    const name = /^\/?(sitemap(?:-\d+)?\.xml)$/.exec(path)?.[1];
    if (!name || (req.method !== 'GET' && req.method !== 'HEAD')) {
      notFound();
      return;
    }

    try {
      const { dir, names } = await getCopy();
      if (!names.has(`${name}.gz`)) {
        notFound();
        return;
      }
      const gzip = ACCEPTS_GZIP.test(String(req.headers['accept-encoding']));
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
      res.setHeader('Vary', 'Accept-Encoding');
      if (gzip) {
        res.setHeader('Content-Encoding', 'gzip');
      }
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const file = createReadStream(join(dir, `${name}.gz`));
      await (gzip ? pipeline(file, res) : pipeline(file, createGunzip(), res));
    } catch (err) {
      if (res.destroyed || res.headersSent) {
        // Too late to send a status. A client that left is not an error.
        if (!CLIENT_LEFT.has((err as NodeJS.ErrnoException).code)) {
          logger('error', 'Sending the sitemap failed:', err);
        }
        return;
      }
      for (const header of res.getHeaderNames()) {
        if (/^(?:content-|cache-control$)/.test(header)) {
          res.removeHeader(header);
        }
      }
      if (next) {
        next(err);
        return;
      }
      logger('error', 'Sitemap generation failed:', err);
      res.statusCode = 500;
      res.end();
    }
  };
}
