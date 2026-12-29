/**
 * A date such as `2026-12-01`, or an object that prints one, such as a `Date` or a `Temporal` value.
 *
 * Two common forms are converted: `2026-12-01 10:00:00`, as databases print it, and `Tue, 01 Dec 2026 10:00:00 GMT`,
 * as HTTP headers do. A time without a zone is in the computer's own time zone, as in `new Date()`. A name in brackets
 * after the time is left out, such as the `[Europe/Paris]` that `Temporal.ZonedDateTime` prints.
 */
export type DateInput = string | { toJSON(): string | null };
export type OneOrMany<T> = T | readonly T[];

export interface SitemapUrl {
  /**
   * A full `http://` or `https://` URL. With `hostname`, it can also be a path that starts with `/` or `./`.
   * Anything else is an error, because `''` and `example.com/a` are more often mistakes than paths.
   */
  url: string;
  /** When the page last changed in a way that matters. Leave it out if you don't know. */
  lastmod?: DateInput;
  /** Google and Bing ignore it. */
  changefreq?:
    'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
  /** From 0 to 1. Google and Bing ignore it. */
  priority?: number;
  /** Every address in an entry follows the rule for `url`, so with `hostname`, an image can be `/a.jpg`. */
  img?: OneOrMany<string | Img>;
  video?: OneOrMany<Video>;
  news?: News;
  /** Every language version of this page, itself included, or its mobile version. */
  links?: readonly Link[];
}
export type SitemapEntry = string | SitemapUrl;
/** Not a string, because `'urls.txt'` would be read as eight one-letter pages. For a file of URLs, use `readLines()`. */
export type Entries = (Iterable<SitemapEntry> | AsyncIterable<SitemapEntry>) &
  object;

export interface Img {
  url: string;
}
export type Link =
  { lang: string; url: string } | { media: string; url: string };

/** Either a list of what is allowed, or a list of what isn't. */
export type Rule<T extends string = string> =
  { allow: readonly T[]; deny?: never } | { deny: readonly T[]; allow?: never };

/** Without a usable thumbnail, title or description, the whole video is left out. */
export interface Video {
  thumbnail_loc: string;
  /** Over 100 characters, it is written with a warning. Google gives no limit for sitemaps, but the XML schema does. */
  title: string;
  /** Google takes up to 2,048 characters. A longer one is written with a warning. */
  description: string;
  /** Google needs `content_loc`, `player_loc` or both. Without either, you get a warning. */
  content_loc?: string;
  player_loc?: string;
  /** Whole seconds, from 1 to 28,800. */
  duration?: number;
  expiration_date?: DateInput;
  rating?: number;
  view_count?: number;
  publication_date?: DateInput;
  family_friendly?: boolean;
  /** Two-letter country codes. */
  restriction?: Rule;
  platform?: Rule<'web' | 'mobile' | 'tv'>;
  requires_subscription?: boolean;
  uploader?: string | { name: string; info?: string };
  live?: boolean;
  tag?: OneOrMany<string>;
}
/** Every field is required. Without one of them, the whole news entry is left out. */
export interface News {
  publication: { name: string; language: string };
  /** Google takes articles from the last two days. An older one stays in the sitemap, with a warning. */
  publication_date: DateInput;
  title: string;
}

/**
 * What reading returns: a `SitemapUrl` with one form per field. You can write it back as it is.
 * Addresses are the text in the file, so a relative one stays relative. Writing checks them.
 */
export interface ParsedUrl extends SitemapUrl {
  lastmod?: string;
  /** Empty if the page has none, and so are `video` and `links`. */
  img: readonly Img[];
  video: readonly ParsedVideo[];
  links: readonly Link[];
  news?: News & { publication_date: string };
}
export interface ParsedVideo extends Video {
  expiration_date?: string;
  publication_date?: string;
  uploader?: { name: string; info?: string };
  /** Empty if the video has none. */
  tag: readonly string[];
}
export interface SitemapRef {
  url: string;
  lastmod?: DateInput;
}

export interface Issue {
  /**
   * What happened to the data.
   * - `entry-dropped`: the page isn't in the output, because its URL is unusable
   * - `value-dropped`: the page is there without this value. If a video, image, link or news entry can't do without
   *   the value, all of it is left out, and `path` names all of it: `video[0]`, not `video[0].title`
   * - `unsupported`: the page is there without this value, which is valid but which this library doesn't handle
   * - `warning`: everything is there, but a search engine may object
   */
  readonly effect:
    'entry-dropped' | 'value-dropped' | 'unsupported' | 'warning';
  /** What it is about, such as `video[0].duration`. `entry` if a line of a list can't be read at all. */
  readonly path: string;
  readonly message: string;
  readonly url?: string;
  /** The line on which the page starts, from 1. Only the functions that read text know it. See `ReadOptions.onLine`. */
  readonly line?: number;
}

/** Options that every entry point takes. */
export interface SharedOptions {
  /** The site's address, such as `https://example.com`. Entries may be paths on it. */
  hostname: string;
  /**
   * Called for each problem, so that you can log it. It doesn't decide whether to go on. `skipInvalid` does.
   * To be stricter, throw. The error that you throw is the one you get back. @default console.warn
   */
  onIssue?: (issue: Issue) => void;
  /**
   * Leave out a page whose URL is unusable, and go on. By default, the first one stops the run with a `TypeError`.
   * If every page of a run is unusable, the run stops anyway, because that is a bug and not a bad row. A run is one call,
   * such as one build of a whole site, or one request for one sitemap. @default false
   */
  skipInvalid?: boolean;
  /** A stylesheet for people who open the sitemap in a browser. */
  xslUrl?: string;
}

/** Options for anything that makes a set of sitemaps with an index. */
export interface SetOptions extends SharedOptions {
  /**
   * The folder that sitemaps are served from: a path on `hostname`, or a full URL on another host.
   *
   * Leave it as `/` if you can. If the files are in storage, have your site forward `/sitemap*` to it.
   * Crawlers accept the other choices only after one more step, which `Submission.needs` names.
   * @default '/'
   */
  sitemapBase?: string;
}

/** What to tell search engines. */
export interface Submission {
  /** The address to submit. */
  readonly url: string;
  /** The line for the `robots.txt` on `hostname`, such as `Sitemap: https://example.com/sitemap.xml`. */
  readonly robotsTxt: string;
  /**
   * What crawlers need before they accept every page on `hostname`. The library can't check that you did it.
   * A page on another host needs more, and is reported to `onIssue`, once for each host.
   * - `nothing`: the sitemaps are at the root of the site
   * - `robots.txt`: they are on another host, so add `robotsTxt` to the site's file
   * - `search-console`: they are in a folder, which covers only the pages in that folder.
   *   Submit `url` in Search Console, unless every page is in the folder
   */
  readonly needs: 'nothing' | 'robots.txt' | 'search-console';
}

/** Text, or chunks of it, such as a file stream or a `fetch` body. Gzip is detected. Not a file path. */
export type Source =
  string | Iterable<string | Uint8Array> | AsyncIterable<string | Uint8Array>;
export interface ReadOptions {
  /**
   * Called for each problem. Reading goes on after bad data, and leaves out a page without a URL.
   * Two things stop it: XML that can't be parsed, and a document that isn't a sitemap or an index, such as a web page.
   * To be stricter, throw. @default console.warn
   */
  onIssue?: (issue: Issue) => void;
  /**
   * Called with the line on which an entry starts, from 1, right before you get that entry. The functions that write
   * report the problems of one entry before they ask for the next, so the last line you got is the line to report.
   */
  onLine?: (line: number) => void;
  /**
   * Fails with a `RangeError` past this many entries in one document, instead of ignoring the rest. `readSet()` counts
   * each sitemap on its own. To limit a whole set, leave the loop. @default 50_000
   */
  maxEntries?: number;
  signal?: AbortSignal;
}

export interface FormatOptions extends Partial<SharedOptions> {
  signal?: AbortSignal;
}
