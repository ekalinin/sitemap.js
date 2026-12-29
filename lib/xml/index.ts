import { format, INDEX, SITEMAP } from './format.js';
import type {
  Entries,
  FormatOptions,
  SharedOptions,
  SitemapRef,
} from './types.js';

export type * from './types.js';

/** One sitemap as chunks of XML. Without `hostname`, every URL must be absolute. */
export function formatSitemap(
  entries: Entries,
  options: FormatOptions = {}
): AsyncIterable<string> {
  return format(SITEMAP, entries, options);
}

/** An index as chunks of XML. A string is the address of a sitemap. Rejects with a `RangeError` past 50,000 sitemaps. */
export function formatIndex(
  sitemaps: (
    Iterable<string | SitemapRef> | AsyncIterable<string | SitemapRef>
  ) &
    object,
  options: FormatOptions = {}
): AsyncIterable<string> {
  return format(INDEX, sitemaps, options);
}

/** The whole sitemap as a string. Rejects with a `RangeError` past 50,000 entries or 50 MB. */
export async function renderSitemap({
  entries,
  ...options
}: SharedOptions & {
  entries: Entries | (() => Entries | Promise<Entries>);
  signal?: AbortSignal;
}): Promise<string> {
  const chunks: string[] = [];
  for await (const chunk of format(SITEMAP, entries, options)) {
    chunks.push(chunk);
  }
  return chunks.join('');
}

export { readIndex, readLines, readSet, readSitemap } from './read.js';
