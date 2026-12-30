import { LIMITS } from '../constants.js';
import { encodedAtOnce } from '../xml/bytes.js';
import { isList, type List } from '../xml/cursor.js';
import {
  chunksOf,
  Documents,
  format,
  INDEX,
  SITEMAP,
  type Output,
} from '../xml/format.js';
import { locate } from '../xml/location.js';
import { destroyable, stoppable } from '../xml/source.js';
import type { Entries, SitemapEntry, SitemapRef } from '../xml/types.js';
import { usageError } from '../xml/usage-error.js';
import { isKnown, tagFor } from './etag.js';
import { isInPart } from './part.js';
import type {
  KeyedSitemap,
  Part,
  Site,
  SitemapKey,
  SiteOptions,
} from './types.js';

const DEFAULT_MAX_AGE = 3600;
const INDEX_NAME = 'sitemap.xml';
const NAME = /^[\w-]{1,100}$/;
const FILE = /^sitemap-([\w-]{1,100})(?:\.([\w-]{1,100}))?\.xml$/;
const TYPE = 'application/xml; charset=utf-8';

type Given = SiteOptions['sitemaps'][string];
/** Every form of a sitemap becomes this one. */
interface Section {
  entries: (key: string) => ReturnType<KeyedSitemap['entries']>;
  keys?: KeyedSitemap['keys'];
  version?: KeyedSitemap['version'];
  maxAge?: number;
}
interface Listed {
  name: string;
  section: Section;
  key: string;
  lastmod?: SitemapRef['lastmod'];
}

type Hold = (stop: () => void) => void;

const isFunction = (value: unknown): boolean => typeof value === 'function';

function checkMaxAge(name: string, value: number): number {
  if (Number.isFinite(value) && value >= 0) return Math.floor(value);
  throw new RangeError(`${name} must be 0 or more seconds, and is ${value}`);
}

function sectionFor(name: string, given: Given): Section {
  if (!NAME.test(name)) {
    throw new TypeError(
      `The name of a sitemap must have 1 to 100 of the characters A-Z a-z 0-9 _ -, and "${name}" doesn't`
    );
  }
  const {
    keys,
    entries,
    version,
    maxAge,
  }: Partial<Omit<KeyedSitemap, 'entries'>> & { entries?: unknown } =
    isFunction(given) || Array.isArray(given)
      ? { entries: given }
      : ((given ?? {}) as KeyedSitemap);
  const rest = {
    ...(maxAge !== undefined && {
      maxAge: checkMaxAge(`The maxAge of "${name}"`, maxAge),
    }),
  };
  if (keys !== undefined) {
    if (!isFunction(keys) || !isFunction(entries)) {
      throw new TypeError(
        `keys and entries of the sitemap "${name}" must be functions`
      );
    }
    return {
      ...rest,
      keys,
      entries: entries as KeyedSitemap['entries'],
      ...(version && { version }),
    };
  }
  if (!isFunction(entries) && !Array.isArray(entries)) {
    throw new TypeError(
      `The entries of the sitemap "${name}" must be an array, or a function that returns a list, because each request reads them again`
    );
  }
  return {
    ...rest,
    entries: () =>
      typeof entries === 'function'
        ? (entries as () => Entries)()
        : (entries as readonly SitemapEntry[]),
  };
}

const typeOf = (value: unknown): string =>
  value === null || value === undefined
    ? String(value)
    : `the type ${typeof value}`;

export function defineSitemap(options: SiteOptions): Site {
  if (typeof Object(options).sitemaps !== 'object' || !options.sitemaps) {
    throw usageError(
      'defineSitemap() needs an object with hostname and sitemaps'
    );
  }
  const { base, submissionOf } = locate(options);
  const root = new URL(base).pathname;
  const siteMaxAge = checkMaxAge('maxAge', options.maxAge ?? DEFAULT_MAX_AGE);
  const { maxBytes = LIMITS.MAX_SITEMAP_BYTES, onIssue } = options;
  if (
    !Number.isInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > LIMITS.MAX_SITEMAP_BYTES
  ) {
    throw new RangeError(
      `maxBytes must be a whole number from 1 to ${LIMITS.MAX_SITEMAP_BYTES}, and is ${maxBytes}`
    );
  }
  const sections = new Map(
    Object.entries(options.sitemaps).map(([name, given]) => [
      name,
      sectionFor(name, given),
    ])
  );
  const { hostname, skipInvalid, xslUrl } = options;
  const writing = {
    hostname,
    ...(onIssue && { onIssue }),
    ...(skipInvalid !== undefined && { skipInvalid }),
    ...(xslUrl !== undefined && { xslUrl }),
  };
  // Checks xslUrl now, and not at the first request
  new Documents(SITEMAP, [], writing);

  /** All of them before the first is read, so that a build doesn't keep a query open. */
  async function list(hold: Hold): Promise<Listed[]> {
    const listed: Listed[] = [];
    const add = (one: Listed): void => {
      if (listed.push(one) <= LIMITS.MAX_SITEMAPS_PER_INDEX) return;
      throw new RangeError(
        `The index holds ${LIMITS.MAX_SITEMAPS_PER_INDEX} sitemaps at most. Use larger groups`
      );
    };
    for (const [name, section] of sections) {
      if (!section.keys) {
        add({ name: `sitemap-${name}.xml`, section, key: '' });
        continue;
      }
      const seen = new Set<string>();
      const keys: unknown = await section.keys();
      if (!isList(keys)) {
        throw usageError(
          `keys of the sitemap "${name}" must return a list, such as an array, and returned ${typeOf(keys)}`
        );
      }
      const { items, stop } = stoppable(keys);
      hold(stop);
      for await (const item of items) {
        if (typeof item !== 'object' || item === null) {
          throw usageError(
            `keys of the sitemap "${name}" must give objects such as { key: '2026-12' }, and gave ${typeOf(item)}`
          );
        }
        const { key, lastmod } = item as SitemapKey;
        if (typeof key !== 'string' || !NAME.test(key)) {
          throw new TypeError(
            `A key of the sitemap "${name}" must have 1 to 100 of the characters A-Z a-z 0-9 _ -, and "${String(key)}" doesn't`
          );
        }
        if (seen.has(key)) {
          throw new TypeError(
            `The sitemap "${name}" has the key "${key}" twice`
          );
        }
        seen.add(key);
        add({
          name: `sitemap-${name}.${key}.xml`,
          section,
          key,
          ...(lastmod != null && { lastmod }),
        });
      }
    }
    return listed;
  }

  const index = (names?: Iterable<string>): AsyncGenerator<string> =>
    destroyable(async function* (hold) {
      const only = names && new Set(names);
      const refs: SitemapRef[] = [];
      for (const { name, lastmod } of await list(hold)) {
        if (only && !only.delete(name)) continue;
        refs.push({
          url: base + name,
          ...(lastmod !== undefined && { lastmod }),
        });
      }
      // These were written, and then their keys went away. The files are there, so list them
      for (const name of only ?? []) {
        if (sectionOf(name)) refs.push({ url: base + name });
      }
      yield* format(INDEX, refs, { ...(onIssue && { onIssue }) });
    });

  /** The XML. It has no chunks if the key has no entries. */
  const xmlOf = (
    name: string,
    { entries, keys }: Section,
    key: string,
    nothingIf: Output['nothingIf'] = {}
  ): ReturnType<typeof destroyable<string>> =>
    destroyable(async function* (hold) {
      const found = await entries(key);
      if (found === undefined || found === null) {
        if (keys) return;
        throw usageError(`The entries of ${name} must be a list`);
      }
      if (!isList(found)) {
        throw usageError(
          `The entries of ${name} must be a list, such as an array, and are ${typeOf(found)}`
        );
      }
      const document = new Documents(
        SITEMAP,
        found as List<SitemapEntry>,
        writing,
        {
          name,
          maxBytes,
          nothingIf: { ...nothingIf, empty: keys !== undefined },
        }
      );
      hold(() => document.stop());
      yield* chunksOf(document);
    });

  /** The sitemap with this name. Only its entries tell whether the key exists. */
  function sectionOf(
    name: string
  ): { section: Section; key: string } | undefined {
    const [, sectionName = '', key] = FILE.exec(name) ?? [];
    const section = sections.get(sectionName);
    if (!section || (section.keys === undefined) !== (key === undefined)) {
      return undefined;
    }
    return { section, key: key ?? '' };
  }

  function find(
    pathname: string
  ): { name: string; section?: Section; key: string } | undefined {
    if (!pathname.startsWith(root)) return undefined;
    const name = pathname.slice(root.length);
    if (name === INDEX_NAME) return { name, key: '' };
    const found = sectionOf(name);
    return found && { name, ...found };
  }

  const missing = (): Response => new Response(null, { status: 404 });

  async function answer(request: Request): Promise<Response> {
    const found = find(new URL(request.url).pathname);
    if (!found) return missing();
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, {
        status: 405,
        headers: { Allow: 'GET, HEAD' },
      });
    }
    const { name, section, key } = found;
    const asked = request.headers.get('if-none-match');
    const caching = (tag: string): Record<string, string> => ({
      ETag: tag,
      'Cache-Control': `public, max-age=${section?.maxAge ?? siteMaxAge}`,
    });
    const unchanged = (tag: string): Response =>
      new Response(null, { status: 304, headers: caching(tag) });

    const version = await section?.version?.(key);
    let tag: string | undefined;
    if (version !== undefined && version !== null) {
      // The options change the XML too. The name keeps the tag of one sitemap from matching another
      const facts = JSON.stringify([name, String(version), hostname, xslUrl]);
      tag = await tagFor(new TextEncoder().encode(facts));
      // `*` asks whether the sitemap exists, and only its entries tell
      if (asked?.trim() !== '*' && isKnown(asked, tag)) return unchanged(tag);
    }
    const content = await encodedAtOnce(
      section ? xmlOf(name, section, key) : index()
    );
    if (content.length === 0) return missing();
    tag ??= await tagFor(content);
    if (isKnown(asked, tag)) return unchanged(tag);
    return new Response(request.method === 'HEAD' ? null : content, {
      headers: { 'Content-Type': TYPE, ...caching(tag) },
    });
  }

  return {
    submission: submissionOf(INDEX_NAME),
    fetch: (request) => answer(request),
    sitemaps: (part?: Part) =>
      destroyable(async function* (hold) {
        const isMine = isInPart(part);
        for (const { name, section, key } of await list(hold)) {
          if (!isMine(name)) continue;
          const xml = xmlOf(name, section, key, { unusable: true });
          hold(xml.destroy);
          yield { name, xml };
        }
      }),
    index,
  };
}
