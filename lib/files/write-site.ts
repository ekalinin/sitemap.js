import type { Part, Site } from '../site/types.js';
import { refuseOldOptions } from '../xml/old-options.js';
import { stoppable } from '../xml/source.js';
import { writeFiles } from './run.js';
import type { Files } from './target.js';
import type { Target, WrittenFiles, WrittenSitemap } from './types.js';

const INDEX_NAME = 'sitemap.xml';
/** In chunks that hold whole entries. */
const LISTED_NAME = /([^/<]+)<\/loc>/g;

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

/** Goes on with an iterator that gave its first value already. */
async function* resumed(
  first: string,
  others: AsyncIterator<string>
): AsyncGenerator<string> {
  yield first;
  yield* { [Symbol.asyncIterator]: () => others };
}

/** Stores a sitemap, and closes its source whatever happens. Returns `false` if there are no chunks. */
async function stored(
  xml: AsyncIterable<string>,
  add: (chunks: AsyncIterable<string>) => Promise<void>
): Promise<boolean> {
  const chunks = xml[Symbol.asyncIterator]();
  try {
    const first = await chunks.next();
    if (first.done) return false;
    await add(resumed(first.value, chunks));
  } catch (error) {
    // The first error is the one to throw
    await Promise.resolve(chunks.return?.()).catch(() => undefined);
    throw error;
  }
  return true;
}

/**
 * Writes the site that `defineSitemap()` describes. With `part`, it writes a share of the sitemaps and no index.
 *
 * With `skipInvalid`, a sitemap whose pages are all unusable isn't written or listed. If no page is usable, it fails.
 * With `part`, that is for `writeSiteIndex()` to decide, because another job may have written some.
 *
 * There is no `gzip`, because the index has the same names that `site.fetch` answers. To compress, do it in `write`
 * and store the file with `Content-Encoding: gzip`.
 */
export async function writeSite(
  site: Site,
  { part, signal, ...target }: Target & { part?: Part; signal?: AbortSignal }
): Promise<WrittenSitemap> {
  refuseOldOptions(target, 'defineSitemap()');
  // Not `<url>`, because a page can declare a namespace there
  const pages = new Counter('</url>');
  let stop = (): void => undefined;
  const work = async (to: Files): Promise<void> => {
    const names: string[] = [];
    let empty = 0;
    const sitemaps = site.sitemaps(part);
    ({ stop } = stoppable(sitemaps));
    for await (const { name, xml } of sitemaps) {
      signal?.throwIfAborted();
      const isStored = await stored(xml, (chunks) =>
        to.add(pages.count(chunks, signal), () => name)
      );
      if (isStored) names.push(name);
      else empty++;
    }
    if (part !== undefined) return;
    if (pages.total === 0) {
      const count = names.length + empty;
      throw new TypeError(
        count > 0
          ? `None of the ${count} sitemaps has a usable page, so there is no new index`
          : 'The site has no sitemaps, because no keys were given, so there is no new index'
      );
    }
    const index = site.index(names);
    ({ stop } = stoppable(index));
    await to.add(index, () => INDEX_NAME);
  };
  const { files } = await writeFiles(target, { signal }, work, () => stop());
  return { ...site.submission, files, count: pages.total };
}

/**
 * Writes the index after parallel jobs. It lists only the files that the jobs wrote, so it can't list a missing one.
 * A sitemap that no job wrote waits for the next run. Fails if `files` is empty, or has a sitemap that the site lacks.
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
  refuseOldOptions(target, 'defineSitemap()');
  if (typeof written === 'string') {
    throw new TypeError('files must be a list, not a string');
  }
  const names = Array.from(written, (file) => file.replace(/^.*[/\\]/s, ''));
  // `files` of a whole build has the index too
  const sitemaps = names.filter((name) => name !== INDEX_NAME);
  if (sitemaps.length === 0) {
    throw new TypeError('No job wrote a sitemap, so there is nothing to list');
  }
  let stop = (): void => undefined;
  const work = async (to: Files): Promise<void> => {
    if (typeof target.dir === 'string') {
      const { checkStored } = await import('./folder.js');
      await checkStored(target.dir, names);
    }
    const listed = site.index(names);
    ({ stop } = stoppable(listed));
    await to.add(
      (async function* () {
        const unlisted = new Set(sitemaps);
        for await (const chunk of listed) {
          signal?.throwIfAborted();
          for (const [, name] of chunk.matchAll(LISTED_NAME)) {
            unlisted.delete(name);
          }
          yield chunk;
        }
        const [name] = unlisted;
        if (name !== undefined) {
          throw new TypeError(
            `The site has no ${name}, so the index can't list it. Use the same site for every job`
          );
        }
      })(),
      () => INDEX_NAME
    );
  };
  const { files } = await writeFiles(target, { signal }, work, () => stop());
  return { ...site.submission, files };
}
