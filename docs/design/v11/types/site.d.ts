// import from 'sitemap/site'
// You answer requests. Loads no node: modules and keeps nothing between requests.
import type { DateInput, Entries, SetOptions, SitemapEntry, Submission } from './xml.js';

type Awaitable<T> = T | Promise<T>;

/** One sitemap. */
export interface ListedSitemap {
  entries: readonly SitemapEntry[] | (() => Awaitable<Entries>);
  /** Overrides the site's `maxAge`. For news, use a few minutes. */
  maxAge?: number;
  keys?: never;
}
/**
 * One sitemap for each key, such as the month a page was added. If your pages have numeric IDs, use `byId()`.
 *
 * A key must never change for a page, and must let you fetch its pages without reading the rest.
 * A page's own URL fails the second test, and its last update fails the first.
 */
export interface KeyedSitemap {
  /** Runs for the index and for builds. Never for a request for one sitemap. */
  keys: () => Awaitable<Iterable<SitemapKey> | AsyncIterable<SitemapKey>>;
  /**
   * The entries for one key. `key` comes from the request's URL, so treat it as untrusted input.
   * It has 1 to 100 characters from `A-Z a-z 0-9 _ -`. No entries, or `undefined`, is a 404.
   */
  entries: (key: string) => Awaitable<Entries | undefined>;
  /**
   * Makes a repeat request a 304 without reading entries. Return a value that changes whenever
   * an entry is added, edited or removed. If you leave this out, the ETag comes from the content.
   */
  version?: (key: string) => Awaitable<string | undefined>;
  /** Overrides the site's `maxAge`. */
  maxAge?: number;
}
export interface IdGroup {
  n: number;
  lastmod?: DateInput;
}
/**
 * Groups pages by ranges of a numeric ID, for IDs that count up. If they are far apart, as with Snowflake IDs,
 * each range holds few pages, so group by month with `keys`. An added, edited or removed page changes one sitemap,
 * and a database can fetch a range by its primary key.
 */
export function byId(options: {
  /**
   * The groups that have pages: the ID divided by `size`, rounded down, and when a page in it last changed. Such as
   * `SELECT id / 5000 AS n, max(changed) AS lastmod FROM book GROUP BY 1`.
   */
  groups: (size: number) => Awaitable<Iterable<IdGroup> | AsyncIterable<IdGroup>>;
  /** The entries with IDs from `first` to `last`, both included. Such as `WHERE id BETWEEN first AND last`. */
  entries: (range: { first: number; last: number }) => Awaitable<Entries>;
  /** IDs per sitemap, 50,000 at most. Don't change it later, because pages would move. @default 5_000 */
  size?: number;
  maxAge?: number;
}): KeyedSitemap;
export interface SitemapKey {
  key: string;
  lastmod?: DateInput;
}

export interface SiteOptions extends SetOptions {
  /**
   * Each name becomes `/sitemap-<name>.xml`, or `/sitemap-<name>.<key>.xml` for each key.
   * One sitemap holds at most 50,000 entries. Past that, the request fails and names the sitemap.
   */
  sitemaps: Readonly<Record<string, ListedSitemap['entries'] | ListedSitemap | KeyedSitemap>>;
  /** Seconds that a CDN or browser may reuse a response. @default 3600 */
  maxAge?: number;
  /**
   * The most bytes of XML in one sitemap. A larger one fails with a `RangeError` that names it.
   * Set it to your host's response limit, to find out in a build and not from a crawler. @default 52_428_800
   */
  maxBytes?: number;
}

/** `'2/8'` is the second of eight jobs. A sitemap stays in the same job when keys are added. */
export type Part = `${number}/${number}`;

export interface Site {
  readonly submission: Submission;
  /**
   * Answers `/sitemap.xml`, which is always an index, and the sitemaps it lists. Anything else is a 404.
   * It is a plain function, so you can pass it on. A site is also a valid default export for Workers, Bun and Deno.
   */
  readonly fetch: (request: Request) => Promise<Response>;
  /**
   * Low level: each sitemap as XML chunks, without the index. To store them, use `writeSite()`.
   * With `skipInvalid`, a sitemap whose pages are all unusable has no chunks. Don't store or list it.
   */
  sitemaps(part?: Part): AsyncIterable<{ readonly name: string; readonly xml: AsyncIterable<string> }>;
  /** Low level: the index, or only the part of it that lists `names`. */
  index(names?: Iterable<string>): AsyncIterable<string>;
}

export function defineSitemap(options: SiteOptions): Site;

/** The parts of Node's request and response that a handler uses, so that this file needs no Node.js types. */
export interface NodeRequest {
  method?: string | undefined;
  url?: string | undefined;
  headers: Readonly<Record<string, string | string[] | undefined>>;
}
export interface NodeResponse {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body?: string | Uint8Array): unknown;
}
export type NodeHandler = (req: NodeRequest, res: NodeResponse, next?: (err?: unknown) => void) => Promise<void>;
/** Turns a site into a handler for `http.createServer()`, Express or Connect. */
export function nodeHandler(site: Site): NodeHandler;
