import { isKnown } from '../site/etag.js';
import type { NodeHandler, NodeRequest, NodeResponse } from '../site/types.js';
import { locate } from '../xml/location.js';
import type { Entries, SitemapEntry } from '../xml/types.js';
import type { SplitOptions } from './types.js';
import { ListSet } from './write-sitemap.js';

const DEFAULT_MAX_AGE = 3600;
const DEFAULT_TIMEOUT = 600;
const MIN_TIMEOUT = 0.001;
const NAME = /^sitemap(?:-\d+)?\.xml$/;
const ACCEPTS_GZIP = /\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/i;

function checkSeconds(name: string, value: number, min: number): number {
  if (Number.isFinite(value) && value >= min) return value;
  throw new RangeError(
    `${name} must be ${min} or more seconds, and is ${value}`
  );
}

/** What a response from Node.js has, and a small one of your own may not. */
type FullResponse = NodeResponse & {
  destroyed?: boolean;
  headersSent?: boolean;
  appendHeader?: (name: string, value: string) => unknown;
};

/**
 * Serves one flat list from temporary files, for a server that runs as one process.
 * For several replicas or serverless, use `defineSitemap()`.
 */
export function serveSitemap({
  entries,
  maxAge = DEFAULT_MAX_AGE,
  timeout = DEFAULT_TIMEOUT,
  onRefreshError = console.error,
  ...options
}: SplitOptions & {
  /** An array, or a function that starts again from the first entry. */
  entries: readonly SitemapEntry[] | (() => Entries | Promise<Entries>);
  /** Seconds before the next request starts a refresh. @default 3600 */
  maxAge?: number;
  /** Seconds that one refresh may take. @default 600 */
  timeout?: number;
  /** Called when a refresh fails. Visitors still get the last copy. @default console.error */
  onRefreshError?: (error: unknown) => void;
}): NodeHandler {
  if (typeof entries !== 'function' && !Array.isArray(entries)) {
    throw new TypeError(
      'entries must be an array, or a function that returns a list, because each refresh reads them again'
    );
  }
  checkSeconds('maxAge', maxAge, 0);
  checkSeconds('timeout', timeout, MIN_TIMEOUT);
  const newSet = (signal?: AbortSignal): ListSet =>
    new ListSet(entries, { ...options, ...(signal && { signal }) }, '.xml');
  // Checks the options now, and not at the first request
  newSet();
  const root = new URL(locate(options).base).pathname;

  // Loads what needs Node.js at the first request, because `sitemap/files` works without it too
  const load = async () => {
    const { Copies, send } = await import('./copies.js');
    const copies = new Copies({
      write(signal) {
        const set = newSet(signal);
        return {
          writeTo: (files) => set.writeTo(files),
          stop: () => set.stop(),
        };
      },
      maxAge,
      timeout,
      onRefreshError,
    });
    return { copies, send };
  };
  let loading: ReturnType<typeof load> | undefined;

  const answer = async (
    { method, headers }: NodeRequest,
    res: FullResponse,
    name: string
  ): Promise<boolean> => {
    const { copies, send } = await (loading ??= load());
    const found = await copies.open(name);
    if (!found) return false;
    const { file, tag, maxAge: left } = found;
    try {
      if (res.destroyed) return true;
      res.setHeader('ETag', tag);
      res.setHeader('Cache-Control', `public, max-age=${left}`);
      if (res.appendHeader) res.appendHeader('Vary', 'Accept-Encoding');
      else res.setHeader('Vary', 'Accept-Encoding');
      if (isKnown(headers['if-none-match']?.toString(), tag)) {
        res.statusCode = 304;
        res.end();
        return true;
      }
      const isGzip = ACCEPTS_GZIP.test(String(headers['accept-encoding']));
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      if (isGzip) res.setHeader('Content-Encoding', 'gzip');
      if (method === 'HEAD') res.end();
      else await send(file, isGzip, res);
      return true;
    } finally {
      await file.close();
    }
  };

  return async (req, res: FullResponse, next) => {
    // Express removes the path that the handler is mounted on from req.url
    const { originalUrl = req.url ?? '' } = req as { originalUrl?: string };
    const path = originalUrl.split('?', 1)[0];
    const name = path.startsWith(root) ? path.slice(root.length) : '';
    const isOurs =
      NAME.test(name) && (req.method === 'GET' || req.method === 'HEAD');
    let isAnswered: boolean;
    try {
      isAnswered = isOurs && (await answer(req, res, name));
    } catch (error) {
      const isStarted = res.headersSent || res.destroyed;
      if (next && !isStarted) {
        next(error);
        return;
      }
      console.error(error);
      if (isStarted) return;
      res.statusCode = 500;
      res.end();
      return;
    }
    if (isAnswered) return;
    if (next) {
      next();
      return;
    }
    res.statusCode = 404;
    res.end();
  };
}
