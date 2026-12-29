import type { SetOptions, Submission } from '../xml/types.js';

/** Where the files go: a folder, or your own function. Never both. */
export type Target =
  | {
      /** Files move into place only after all of them are complete. A file that would stay the same isn't touched. */
      dir: string;
      write?: never;
    }
  | {
      /**
       * Stores one file. Resolve once it is stored. Files arrive one at a time and the index comes last,
       * so a failed upload never leaves an index that lists it.
       *
       * `content` is bytes because S3 and R2 need to know the length first.
       */
      write: (
        name: string,
        content: Uint8Array<ArrayBuffer>,
        info: { contentType: string }
      ) => Promise<unknown>;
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
