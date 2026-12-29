import type { Part, Site } from '../site/types.js';
import { writeFiles } from './run.js';
import type { Target, WrittenFiles, WrittenSitemap } from './types.js';

const INDEX_NAME = 'sitemap.xml';

/** Counts a tag in chunks that hold whole entries, which is how a site makes them. */
class Counter {
  total = 0;

  constructor(private readonly tag: string) {}

  async *count(
    chunks: AsyncIterable<string>,
    signal?: AbortSignal
  ): AsyncGenerator<string> {
    for await (const chunk of chunks) {
      signal?.throwIfAborted();
      this.total += chunk.split(this.tag).length - 1;
      yield chunk;
    }
  }
}

/** Returns `undefined` if there are no chunks. */
async function started(
  chunks: AsyncIterable<string>
): Promise<AsyncIterable<string> | undefined> {
  const iterator = chunks[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done) return undefined;
  return (async function* () {
    try {
      yield first.value;
      yield* { [Symbol.asyncIterator]: () => iterator };
    } finally {
      await iterator.return?.();
    }
  })();
}

/**
 * Writes the site that `defineSitemap()` describes. With `part`, it writes a share of the sitemaps and no index.
 *
 * With `skipInvalid`, a sitemap whose pages are all unusable isn't written or listed. If that leaves no sitemap, it fails.
 * With `part`, that is for `writeSiteIndex()` to decide, because another job may have written some.
 *
 * There is no `gzip`, because the index has the same names that `site.fetch` answers. To compress, do it in `write`
 * and store the file with `Content-Encoding: gzip`.
 */
export async function writeSite(
  site: Site,
  { part, signal, ...target }: Target & { part?: Part; signal?: AbortSignal }
): Promise<WrittenSitemap> {
  const pages = new Counter('<url>');
  const { files } = await writeFiles(target, { signal }, async (to) => {
    const names: string[] = [];
    let empty = 0;
    for await (const { name, xml } of site.sitemaps(part)) {
      signal?.throwIfAborted();
      const chunks = await started(xml);
      if (!chunks) {
        empty++;
        continue;
      }
      await to.add(pages.count(chunks, signal), () => name);
      names.push(name);
    }
    if (part !== undefined) return;
    if (empty > 0 && names.length === 0) {
      throw new TypeError(
        `None of the ${empty} sitemaps has a usable page, so nothing was written`
      );
    }
    await to.add(site.index(names), () => INDEX_NAME);
  });
  return { ...site.submission, files, count: pages.total };
}

/**
 * Writes the index after parallel jobs. It lists only the files that the jobs wrote, so it can't list a missing one.
 * A sitemap that no job wrote waits for the next run. Fails if `files` is empty.
 */
export async function writeSiteIndex(
  site: Site,
  {
    files: written,
    signal,
    ...target
  }: Target & {
    /** The `files` that every job returned. */ files: Iterable<string>;
    signal?: AbortSignal;
  }
): Promise<WrittenFiles> {
  if (typeof written === 'string') {
    throw new TypeError('files must be a list, not a string');
  }
  const names = Array.from(written, (file) => file.replace(/^.*[/\\]/s, ''));
  if (names.length === 0) {
    throw new TypeError('No job wrote a sitemap, so there is nothing to list');
  }
  const sitemaps = new Counter('<sitemap>');
  const { files } = await writeFiles(target, { signal }, async (to) => {
    const index = sitemaps.count(site.index(names), signal);
    await to.add(
      (async function* () {
        yield* index;
        if (sitemaps.total === 0) {
          throw new TypeError(
            `The site has no sitemap with one of the names in files, such as ${names[0]}`
          );
        }
      })(),
      () => INDEX_NAME
    );
  });
  return { ...site.submission, files };
}
