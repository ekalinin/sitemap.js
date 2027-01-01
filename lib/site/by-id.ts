import { LIMITS } from '../constants.js';
import { isList } from '../xml/cursor.js';
import { refuseOldOptions } from '../xml/old-options.js';
import { destroyable, stoppable } from '../xml/source.js';
import type { Entries } from '../xml/types.js';
import { usageError } from '../xml/usage-error.js';
import type { Awaitable, IdGroup, KeyedSitemap, SitemapKey } from './types.js';

/** 10,000 pages took 12.5 ms of CPU time in the Workers runtime on an Apple M5 Pro, and the free plan allows 10 ms. */
const DEFAULT_SIZE = 5_000;
/** What `String()` gives for a whole number, so 007 and 1e3 aren't keys. */
const NUMBER = /^(?:0|[1-9]\d*)$/;

/**
 * Groups pages by ranges of a numeric ID, for IDs that count up. If they are far apart, as with Snowflake IDs,
 * each range holds few pages, so group by month with `keys`. An added, edited or removed page changes one sitemap,
 * and a database can fetch a range by its primary key.
 */
export function byId({
  groups,
  entries,
  size = DEFAULT_SIZE,
  maxAge,
  ...others
}: {
  /**
   * The groups that have pages: the ID divided by `size`, rounded down, and when a page in it last changed. Such as
   * `SELECT id / 5000 AS n, max(changed) AS lastmod FROM book GROUP BY 1`.
   */
  groups: (
    size: number
  ) => Awaitable<Iterable<IdGroup> | AsyncIterable<IdGroup>>;
  /** The entries with IDs from `first` to `last`, both included. Such as `WHERE id BETWEEN first AND last`. */
  entries: (range: { first: number; last: number }) => Awaitable<Entries>;
  /** IDs per sitemap, 50,000 at most. Don't change it later, because pages would move. @default 5_000 */
  size?: number;
  maxAge?: number;
}): KeyedSitemap {
  refuseOldOptions(others, 'defineSitemap()');
  const max = LIMITS.MAX_SITEMAP_ITEM_LIMIT;
  if (!Number.isInteger(size) || size < 1 || size > max) {
    throw new RangeError(
      `size must be a whole number from 1 to ${max}, and is ${size}`
    );
  }
  const isGroup = (n: unknown): n is number =>
    typeof n === 'number' && n >= 0 && Number.isSafeInteger((n + 1) * size);

  const keys = (): AsyncGenerator<SitemapKey> =>
    destroyable(async function* (hold) {
      const found: unknown = await groups(size);
      if (!isList(found)) {
        throw usageError('groups() must return a list, such as an array');
      }
      const { items, stop } = stoppable(found);
      hold(stop);
      for await (const item of items) {
        const { n, lastmod } = Object(item) as IdGroup;
        if (!isGroup(n) || !Number.isInteger(n)) {
          throw new TypeError(
            `groups() must give n as a whole number, and gave the ${typeof n} ${String(n)}`
          );
        }
        yield { key: String(n), ...(lastmod != null && { lastmod }) };
      }
    });
  return {
    keys,
    entries: (key) => {
      const n = Number(key);
      if (!NUMBER.test(key) || !isGroup(n)) return undefined;
      return entries({ first: n * size, last: n * size + size - 1 });
    },
    ...(maxAge !== undefined && { maxAge }),
  };
}
