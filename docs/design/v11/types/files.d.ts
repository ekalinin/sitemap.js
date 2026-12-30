// import from 'sitemap/files'
// You run a job, and it writes files. Loads node:fs only when you pass `dir`.
import type { Entries, SetOptions, SitemapEntry, Submission } from './xml.js';
import type { NodeHandler, Part, Site } from './site.js';

/** Where the files go: a folder, or your own function. Never both. */
export type Target =
  | { /** Files move into place only after all of them are complete. A file that would stay the same isn't touched. */ dir: string; write?: never }
  | {
      /**
       * Stores one file. Resolve once it is stored. Files arrive one at a time and the index comes last,
       * so a failed upload never leaves an index that lists it.
       *
       * `content` is bytes because S3 and R2 need to know the length first.
       */
      write: (name: string, content: Uint8Array<ArrayBuffer>, info: { contentType: string }) => Promise<unknown>;
      dir?: never;
    };

export interface SplitOptions extends SetOptions {
  /** Entries per sitemap. @default 45_000 */
  limit?: number;
  /** Bytes of XML per sitemap, before compression. A new sitemap starts at whichever limit comes first. @default 52_428_800 */
  maxBytes?: number;
}
export interface WrittenFiles extends Submission {
  /** The files that this run made, with the index last. Paths with `dir`, names with `write`. */
  files: string[];
}
export interface WrittenSitemap extends WrittenFiles {
  /** Pages written. */
  count: number;
}

/**
 * Writes one flat list. If it fits in one file, that file is `sitemap.xml`.
 * If not, `sitemap.xml` is an index of `sitemap-0.xml`, `sitemap-1.xml` and so on.
 *
 * Files are cut by position, so put the oldest entries first. Then a new page changes only the last file.
 * A removed page still changes every file after it. If that matters, use `defineSitemap()` with `byId()`.
 */
export function writeSitemap(
  options: SplitOptions &
    Target & {
      entries: Entries | (() => Entries | Promise<Entries>);
      /** Compress every file and add `.gz` to its name. The address to submit is then `/sitemap.xml.gz`. */
      gzip?: boolean;
      signal?: AbortSignal;
    }
): Promise<WrittenSitemap>;

/**
 * Writes the site that `defineSitemap()` describes. With `part`, it writes a share of the sitemaps and no index.
 *
 * With `skipInvalid`, a sitemap whose pages are all unusable isn't written or listed. If no page is usable, it fails.
 * With `part`, that is for `writeSiteIndex()` to decide, because another job may have written some.
 *
 * There is no `gzip`, because the index has the same names that `site.fetch` answers. To compress, do it in `write`
 * and store the file with `Content-Encoding: gzip`.
 */
export function writeSite(site: Site, options: Target & { part?: Part; signal?: AbortSignal }): Promise<WrittenSitemap>;
/**
 * Writes the index after parallel jobs. It lists only the files that the jobs wrote, so it can't list a missing one.
 * A sitemap that no job wrote waits for the next run. Fails if `files` is empty, or has a sitemap that the site lacks.
 */
export function writeSiteIndex(
  site: Site,
  options: Target & { /** The `files` that every job returned. */ files: Iterable<string>; signal?: AbortSignal }
): Promise<WrittenFiles>;

/**
 * Serves one flat list from temporary files, for a server that runs as one process.
 * For several replicas or serverless, use `defineSitemap()`.
 */
export function serveSitemap(
  options: SplitOptions & {
    /** An array, or a function that starts again from the first entry. */
    entries: readonly SitemapEntry[] | (() => Entries | Promise<Entries>);
    /** Seconds before the next request starts a refresh. @default 3600 */
    maxAge?: number;
    /** Seconds that one refresh may take. @default 600 */
    timeout?: number;
    /** Called when a refresh fails. Visitors still get the last copy. @default console.error */
    onRefreshError?: (error: unknown) => void;
  }
): NodeHandler;
