// import from 'sitemap/live'
// You report changes. The published sitemaps are the state, so there is no database.
import type { Entries, ParsedUrl, SetOptions, SitemapEntry, Submission } from './xml.js';
import type { Part } from './site.js';

/** Object storage, or a folder. Needs a write that fails if the object changed, such as `If-Match` on S3. */
export interface Store {
  get(name: string): Promise<{ text: string; etag: string } | undefined>;
  /**
   * Stores `text` if the object still has this ETag, or if `null`, doesn't exist yet.
   * Returns `false` if somebody else wrote first. The library then reads it again and retries.
   */
  put(name: string, text: string, ifMatch: string | null): Promise<boolean>;
}
/** A folder that one process writes to. */
export function folderStore(dir: string): Store;

export type Change = { put: SitemapEntry; remove?: never } | { remove: string; put?: never };

/** What to send to IndexNow, or purge from a cache. */
export interface Applied {
  /** Every page that you named, also if an earlier try already stored it. So a retry never loses one. */
  readonly urls: readonly { url: string; type: 'put' | 'removed' }[];
  /** The files that this run wrote, with the index last. Empty if nothing changed. */
  readonly files: readonly string[];
}
export interface Synced {
  readonly urls: readonly { url: string; type: 'added' | 'changed' | 'removed' }[];
  readonly files: readonly string[];
}
/** `sync()` stopped after it stored some changes. Running it again finishes the work, but doesn't repeat `done.urls`. */
export class UnfinishedSync extends Error {
  readonly done: Synced;
}

export interface LiveOptions extends SetOptions {
  store: Store;
  /**
   * The number of sitemaps in a new set, which can't change later. Each holds 50,000 entries and `maxBytes` at most,
   * so leave room to grow. @default 16
   */
  shards?: number;
  /** The most bytes of XML in one sitemap. A change that would make one larger fails. @default 52_428_800 */
  maxBytes?: number;
}
export interface LiveSitemap {
  readonly submission: Submission;
  /**
   * Applies known changes. Reads and writes only the sitemaps that hold those pages. Safe to repeat.
   * Fails if something else made the sitemaps, because it couldn't tell where a page is.
   */
  apply(changes: Iterable<Change> | AsyncIterable<Change>): Promise<Applied>;
  /**
   * Makes the set match the whole site. It holds the site's entries in memory.
   *
   * `entries` is a function because `sync()` first reads what is published. A page that `apply()` changes after that
   * stays as `apply()` left it, so the two can overlap. For that to hold, read your data inside the function,
   * and not from a replica that is behind. Otherwise, a page that was published just before looks removed.
   */
  sync(
    entries: () => Entries | Promise<Entries>,
    options?: {
      /** Without this, it refuses to remove more than half of the pages. */
      allowShrink?: boolean;
    } & (
      | { /** Handle a share of the sitemaps, to use less memory or run jobs in parallel. */ part?: Part; takeOver?: never }
      | {
          /**
           * Replace sitemaps that something else made, such as `writeSitemap()`. Without this, it refuses.
           * Its old files stay in the store, and the index stops listing them.
           */
          takeOver?: boolean;
          part?: never;
        }
    )
  ): Promise<Synced>;
  entries(): AsyncIterable<ParsedUrl>;
}
export function openSitemap(options: LiveOptions): LiveSitemap;
