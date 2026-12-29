# Breaking changes

This is part of the approved [design](README.md). Nothing here is built yet.

The next release is already a major, because the changelog's Unreleased section has breaking changes. So the change has two steps:

1. **v11 adds.** The new functions get their own entry points: `sitemap/xml`, `sitemap/files`, `sitemap/site` and `sitemap/live`. Everything you import from `sitemap` keeps working and is marked deprecated. It needs Node.js 24 or later, where v10 needs 22.22.1. [Support for Node.js 22 ends on 2027-04-30](https://github.com/nodejs/Release).
2. **v12 removes** the `sitemap` entry point. Everything on this page happens when you change an import, or at v12 at the latest.

For most people, moving to v12 means changing one import:

```diff
-import { writeSitemap } from 'sitemap';
+import { writeSitemap } from 'sitemap/files';
```

## Changes that raise no error

Check these first. The code still runs, but the output differs.

| Change | v10 | v12 |
| --- | --- | --- |
| A bad value, such as a priority of 7 | Written anyway, with a warning | Left out, with a warning. The page stays |
| A number given as a string, such as `view_count: '12'` from a database | Written | Left out, with a warning. Convert it with `Number()` |
| A video without a thumbnail, title or description | Written with empty tags, and a warning | The whole video is left out, with a warning. The page stays |
| A news entry without one of its fields | Written with empty tags, and a warning | The whole news entry is left out, with a warning. The page stays |
| An image without a `url` | Written as `https://example.com/undefined` | Left out, with a warning |
| An image, video or link address such as `images/a.jpg` | Completed with `hostname` | Left out, with a warning. Without its thumbnail, the whole video goes. Start the address with `/` |
| A retired field, such as an image caption or a video price | Written | Left out and reported |
| A bad `lastmod` | Stops the run | Left out, with a warning |
| A `lastmod` that only JavaScript reads, such as `Dec 1, 2026` or a number | Converted | Left out, with a warning. `2026-12-01 10:00:00` and HTTP dates are still converted |
| A page on another host | Written | Written, with one warning for each host |
| Reading more than 50,000 pages from one sitemap | Stops at 50,000, with a warning | Fails. To read more, raise `maxEntries` |
| Reading something that isn't a sitemap, such as a web page | An empty list, with warnings | Fails |
| `files` in the result of `writeSitemap()` | The index is first | The index is last. For its address, use `url` |
| A date without a time, `2026-12-01` | Written as `2026-12-01T00:00:00.000Z` | Written as you gave it |
| `priority: 0.75` | Rounded to `0.8` | Written as `0.75` |
| `priority: 1` | Written as `1.0` | Written as `1` |
| The index | No `<lastmod>` | `writeSitemap()` adds the newest `lastmod` in each sitemap. A site adds the date that you give each key |
| `simpleSitemapAndIndex()`, once moved to `writeSitemap()` | `sitemap-index.xml.gz` | `sitemap.xml`, or `sitemap.xml.gz` with `gzip`. Resubmit the address, or redirect the old one |

A page with an unusable URL still stops the run, as in v10. To leave it out, pass `skipInvalid`. If every page of the run is unusable, it stops anyway.

## Addresses that become errors

v10 puts `hostname` in front of anything that isn't a full URL, so a mistake becomes a page. From v12, an entry's `url` must be a full `http://` or `https://` URL, or a path that starts with `/` or `./`.

| `url` | v10, with `https://example.com` | v12 |
| --- | --- | --- |
| `''` | `https://example.com/` | Error |
| `'example.com/a'` | `https://example.com/example.com/a` | Error |
| `'https//typo'` | `https://example.com/https//typo` | Error |
| `'//cdn.example.com/a'` | `https://cdn.example.com/a` | Error. Write `https:` |
| `'/a\tb'`, with a tab or line break | `https://example.com/ab` | Error |
| `'about'`, `'../up'`, `'?q=1'` | `https://example.com/about`, and so on | Error. Start it with `/` |

The last row is the one to look for, because v10 did what you meant. `hostname` can no longer contain a path such as `https://example.com/blog/`. Put the path in each entry.

## Options

Plain JavaScript gets no type errors, so v12 throws a `TypeError` for each of these and names the replacement.

| v10 | v12 |
| --- | --- |
| `level`, `logger` | `onIssue`. Like a logger, it can't make the run go on |
| `errorHandler` | `skipInvalid: true` to go on, or throw from `onIssue` to be stricter |
| `logger` in `serveSitemap()`, for failed refreshes | `onRefreshError` |
| `publicBasePath`, `sitemapHostname` | `sitemapBase`, a path or a full URL |
| `lastmodDateOnly` | Pass a date without a time |
| `xmlns` | Nothing. The standard namespaces are always declared, and custom ones are gone |

`hostname`, `entries`, `dir`, `limit`, `gzip`, `signal`, `maxAge`, `timeout` and `xslUrl` don't change.

## Entry fields

The compiler derived this list from v10's types.

| v10 | v12 |
| --- | --- |
| `priority` or video `rating` as a string | A number |
| `family_friendly`, `requires_subscription`, `live` as `'yes'` or `'no'` | `true` or `false`, which v10 also accepts |
| `restriction: 'IE GB'` with `'restriction:relationship': 'deny'` | `restriction: { deny: ['IE', 'GB'] }` |
| `platform` with `'platform:relationship'` | `platform: { allow: ['web', 'tv'] }` |
| `'uploader:info'` | `uploader: { name, info }` |
| `links` with `hreflang` | `links` with `lang` |
| `lastmodfile`, `lastmodISO`, `lastmodrealtime` | `lastmod`. For a file, pass `(await stat(path)).mtime` |
| `fullPrecisionPriority` | Always on |
| `expires`, `ampLink`, `androidLink` | Gone |
| Image `caption`, `title`, `geoLocation`, `license` | Gone |
| News `access`, `genres`, `keywords`, `stock_tickers` | Gone |
| Video `category`, `gallery_loc`, `price`, `id`, their attributes, `'player_loc:autoplay'`, `'player_loc:allow_embed'` | Gone |

Reading a sitemap and writing it back loses the fields that are gone. The reader reports each one it finds.

## CLI

| v10 | v12 |
| --- | --- |
| `sitemap < urls.txt`, `sitemap urls.txt` | Still works, and prints the new form, `sitemap write urls.txt`, to standard error |
| `--parse a.xml` | `sitemap read a.xml`. Empty `img`, `video` and `links` lists are left out. It also reads an index, which v10 refused |
| `--validate a.xml` | `sitemap check a.xml`, also for an index. It doesn't need `xmllint`, but it isn't a full schema check |
| `--index --index-base-url URL` | `sitemap split -H SITE --base URL -o DIR`. Leave out `--base` if `URL` is the root of the site. The index goes in the folder, not to standard output |
| `--prepend old.xml` | `sitemap write old.xml new.txt` |
| `--parse --single-line-json` | `sitemap read a.xml \| jq -sc .` |

An old flag exits with 2, and the message names the new command. In v11, the old flags still work.

These also change:

- **Exit status 2** means that the command couldn't run, such as when a file is missing. v10 used 1.
- **A bad line** means no output at all. v10 printed part of a sitemap. A line is bad if it has no usable URL. A bad value, such as a priority of 7, or a repeated URL is left out with a note.
- **An empty list** is an error. v10 wrote a sitemap without pages.
- **Every file you name** is read. v10 ignored all but the first.
- **A tab in a list** separates the URL from its `lastmod`. v10 joined them into one URL.

## Every v10 export

A script made this table from v10's exports, so none is missing.

| v10 | Now | What to do |
| --- | --- | --- |
| `renderSitemap` | `renderSitemap` from `sitemap/xml` | Change the import. Same call. |
| `RenderSitemapOptions`, `SitemapOptions` | `SharedOptions` from `sitemap/xml` | See the option table. |
| `writeSitemap` | `writeSitemap` from `sitemap/files` | Change the import. Same call. |
| `WriteSitemapOptions`, `SplitSitemapOptions` | `SplitOptions` from `sitemap/files` | See the option table. |
| `WrittenSitemap` | `WrittenSitemap` from `sitemap/files` | Change the import. |
| `serveSitemap`, `ServeSitemapOptions` | `serveSitemap` from `sitemap/files` | Change the import. With replicas or serverless, move to `defineSitemap()`. |
| `SitemapHandler` | `NodeHandler` from `sitemap/site` | Renamed. |
| `simpleSitemapAndIndex`, `SimpleSitemapAndIndexOptions` | `writeSitemap` from `sitemap/files` | The index becomes `sitemap.xml`, not `sitemap-index.xml`. Gzip is off unless you ask for it. For a file of URLs, pass `readLines()`. |
| `SitemapAndIndexStream`, `SitemapAndIndexStreamOptions` | `writeSitemap` from `sitemap/files` | `write` replaces `getSitemapStream`. |
| `SitemapStream`, `SitemapStreamOptions` | `formatSitemap` from `sitemap/xml` | Pass the function to `pipeline()`. It takes a source, so there is no `write()` or `end()`. |
| `SitemapIndexStream`, `SitemapIndexStreamOptions` | `formatIndex` from `sitemap/xml` | Same change. It also takes URLs as strings. |
| `SitemapItemStream`, `SitemapItemStreamOptions` | Nothing | Internal XML writer. No replacement. |
| `streamToPromise` | `renderSitemap` from `sitemap/xml` | For an index, use `formatIndex()`, or you get a sitemap of sitemaps. Without a `hostname`, use `formatSitemap()`. Join the chunks of both with `(await Array.fromAsync(chunks)).join('')`. You get a string, not a `Buffer`. |
| `XMLToSitemapItemStream`, `XMLToSitemapItemStreamOptions`, `parseSitemap`, `SaxParserStreamOptions` | `readSitemap` from `sitemap/xml` | Loop over it, or pass it to `pipeline()`. For an array, use `Array.fromAsync()`. |
| `XMLToSitemapIndexStream`, `XMLToSitemapIndexItemStreamOptions`, `parseSitemapIndex` | `readIndex` from `sitemap/xml` | Same change. To read the listed sitemaps too, use `readSet()`. |
| `ObjectStreamToJSON`, `ObjectStreamToJSONOptions`, `IndexObjectStreamToJSON`, `IndexObjectStreamToJSONOptions` | Nothing | A three-line generator with `JSON.stringify()`. |
| `lineSeparatedURLsToSitemapOptions`, `ReadlineStream`, `ReadlineStreamOptions` | `readLines` from `sitemap/xml` | Same input. A tab now separates the URL from its date. |
| `mergeStreams` | Nothing | An async generator with a `yield*` for each source. |
| `normalizeURL` | Nothing | Internal. No replacement. |
| `xmlLint` | Nothing | Run `xmllint` yourself with the files in `schema/`, or use `sitemap check`, which is less strict. |
| `SitemapItemLoose`, `SitemapItem`, `SitemapEntry`, `SitemapEntries`, `RereadableEntries` | `SitemapEntry` from `sitemap/xml` | `SitemapUrl` for what you write, `ParsedUrl` for what you read, `Entries` for a source. |
| `IndexItem` | `SitemapRef` from `sitemap/xml` | Renamed. |
| `VideoItem`, `VideoItemLoose`, `PriceType`, `Resolution` | `Video` from `sitemap/xml` | See the field table. |
| `NewsItem` | `News` from `sitemap/xml` | See the field table. |
| `Img` | `Img` from `sitemap/xml` | See the field table. |
| `LinkItem` | `Link` from `sitemap/xml` | See the field table. |
| `ErrorLevel`, `ErrorHandler`, `Logger` | `Issue` from `sitemap/xml` | `onIssue` to log problems, `skipInvalid` to go on after a bad URL, and `onRefreshError` for `serveSitemap()`. |
| `EnumChangefreq`, `EnumYesNo`, `EnumAllowDeny` | `SitemapUrl` from `sitemap/xml` | Plain values: `'daily'`, `true`, `{ allow: [...] }`. |
| `TagNames`, `IndexTagNames`, `StringObj` | Nothing | Internal. No replacement. |
| `LIMITS`, `DEFAULT_SITEMAP_ITEM_LIMIT` | Nothing | Splitting is automatic, and other functions fail with a `RangeError` that names the limit. |
| 12 names: `validateSMIOptions` to `isAllowDeny` | `Issue` from `sitemap/xml` | Every function checks its input. To check data only, loop over `formatSitemap()` with `onIssue` and `skipInvalid`. |
| 38 names: `NoURLError` to `InvalidXMLAttributeNameError` | `Issue` from `sitemap/xml` | Bad data is an `Issue` with a `path`. A bad option is a `TypeError` or `RangeError`. |
