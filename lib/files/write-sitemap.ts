import { DEFAULT_SITEMAP_ITEM_LIMIT, LIMITS } from '../constants.js';
import { Documents, format, INDEX, SITEMAP } from '../xml/format.js';
import { locate } from '../xml/location.js';
import type { Entries, SitemapRef } from '../xml/types.js';
import { writeFiles } from './run.js';
import type { Files } from './target.js';
import type { SplitOptions, Target, WrittenSitemap } from './types.js';

type Lists = Entries | (() => Entries | Promise<Entries>);

function checkWhole(name: string, value: number, max: number): number {
  if (Number.isInteger(value) && value >= 1 && value <= max) return value;
  throw new RangeError(
    `${name} must be a whole number from 1 to ${max}, and is ${value}`
  );
}

/** One flat list as a set of files. It checks the options at once, and reads nothing before `writeTo()`. */
export class ListSet {
  private readonly base: string;
  private readonly documents: Documents;
  private readonly limit: number;

  constructor(
    entries: Lists,
    private readonly options: SplitOptions & { signal?: AbortSignal },
    /** The end of each name. */
    private readonly extension: string
  ) {
    const {
      limit = DEFAULT_SITEMAP_ITEM_LIMIT,
      maxBytes = LIMITS.MAX_SITEMAP_BYTES,
    } = options;
    this.base = locate(options).base;
    this.limit = checkWhole('limit', limit, LIMITS.MAX_SITEMAP_ITEM_LIMIT);
    this.documents = new Documents(SITEMAP, entries, options, {
      isSplit: true,
      maxEntries: limit,
      maxBytes: checkWhole('maxBytes', maxBytes, LIMITS.MAX_SITEMAP_BYTES),
    });
  }

  /** Returns the number of pages. */
  async writeTo(files: Files): Promise<number> {
    const { documents, extension } = this;
    const sitemaps: SitemapRef[] = [];
    let failure: { error: unknown } | undefined;
    try {
      await documents.open();
      do {
        const i = sitemaps.length;
        if (i === LIMITS.MAX_SITEMAPS_PER_INDEX) {
          throw new RangeError(
            `The entries need more than ${LIMITS.MAX_SITEMAPS_PER_INDEX} sitemaps, the most an index can list. Raise limit, which is ${this.limit}`
          );
        }
        const name = `sitemap-${i}${extension}`;
        await files.add(documents.chunks(), () =>
          i === 0 && !documents.hasMore ? `sitemap${extension}` : name
        );
        const { lastmod } = documents;
        sitemaps.push({
          url: this.base + name,
          ...(lastmod !== undefined && { lastmod }),
        });
      } while (documents.hasMore);
    } catch (error) {
      failure = { error };
      throw error;
    } finally {
      await documents.close(failure);
    }
    if (sitemaps.length > 1) {
      const { signal } = this.options;
      const index = format(INDEX, sitemaps, { ...(signal && { signal }) });
      await files.add(index, () => `sitemap${extension}`);
    }
    return documents.count;
  }

  stop(): void {
    this.documents.stop();
  }
}

/**
 * Writes one flat list. If it fits in one file, that file is `sitemap.xml`.
 * If not, `sitemap.xml` is an index of `sitemap-0.xml`, `sitemap-1.xml` and so on.
 *
 * Files are cut by position, so put the oldest entries first. Then a new page changes only the last file.
 * A removed page still changes every file after it. If that matters, use `defineSitemap()` with `byId()`.
 */
export async function writeSitemap({
  entries,
  gzip = false,
  ...options
}: SplitOptions &
  Target & {
    entries: Lists;
    /** Compress every file and add `.gz` to its name. The address to submit is then `/sitemap.xml.gz`. */
    gzip?: boolean;
    signal?: AbortSignal;
  }): Promise<WrittenSitemap> {
  const extension = gzip ? '.xml.gz' : '.xml';
  const set = new ListSet(entries, options, extension);
  const { files, result: count } = await writeFiles(
    options,
    { gzip, signal: options.signal },
    (to) => set.writeTo(to),
    () => set.stop()
  );
  return {
    ...locate(options).submissionOf(`sitemap${extension}`),
    files,
    count,
  };
}
