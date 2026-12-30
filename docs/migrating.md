# Move from v10 to v11

v11 keeps every v10 function. The new ones have their own entry points, so you can move one import at a time, or wait. v12 removes the old ones.

| What | In v11 | In v12 |
| --- | --- | --- |
| `import { … } from 'sitemap'` | Works as in v10, and your editor strikes the names through | Gone |
| Old CLI flags, such as `--parse` | Work, and print a note that names the new command | Exit with 2 |
| `sitemap/xml`, `sitemap/files`, `sitemap/site` and the CLI commands | New | Stay |

## Upgrade the package

1. Use Node.js 24 or later. v10 needed 22.22.1.
2. Install v11, and read the breaking changes in the [changelog](../CHANGELOG.md). They affect some v10 code that you don't change.
3. Run your tests, and compare a sitemap from before the upgrade with a new one:

   ```sh
   npx sitemap diff old.xml new.xml
   ```

   It prints a line for each page that was added, removed or changed. It compares sitemaps and not an index, and it leaves out the [fields that are gone](#entry-fields). It says which ones it found.

## Move one import

Pick the entry point for what your code does, as in the [README](../README.md). For many projects, only the import changes:

```diff
-import { writeSitemap } from 'sitemap';
+import { writeSitemap } from 'sitemap/files';
```

Then run `sitemap diff` again, and read the next two sections if anything differs. Your data goes through stricter checks.

### Common changes

**A stream becomes a function.** Pass it to `pipeline()` without calling it. This is v10:

```js
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { SitemapStream, XMLToSitemapItemStream } from 'sitemap';

await pipeline(
  createReadStream('old.xml'),
  new XMLToSitemapItemStream(),
  new SitemapStream(),
  createWriteStream('new.xml')
);
```

This is v11:

```js
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { formatSitemap, readSitemap } from 'sitemap/xml';

await pipeline(
  createReadStream('old.xml'),
  readSitemap,
  formatSitemap,
  createWriteStream('new.xml')
);
```

To pass options, wrap the function: `(pages) => formatSitemap(pages, { hostname })`.

**`write()` and `end()` become a list.** `streamToPromise(stream)` becomes `renderSitemap()`, which returns a string and not a `Buffer`:

```js
import { renderSitemap } from 'sitemap/xml';

const xml = await renderSitemap({
  hostname: 'https://example.com',
  entries: ['/', { url: '/blog', changefreq: 'daily' }],
});
```

**`SitemapAndIndexStream` and `simpleSitemapAndIndex()` become `writeSitemap()`.** It writes to a folder with `dir`, or sends each file to your function with `write`. The address is always `sitemap.xml`, and not `sitemap-index.xml`. Submit the new address, or redirect the old one.

A list that fits in one sitemap gets no index: `sitemap.xml` holds the pages, and there is no `sitemap-0.xml`. If you write to the same folder as before, delete the old `sitemap-index.xml` and `sitemap-0.xml`, or they stay there and go out of date.

```js
import { createReadStream } from 'node:fs';
import { writeSitemap } from 'sitemap/files';
import { readLines } from 'sitemap/xml';

await writeSitemap({
  hostname: 'https://example.com',
  entries: readLines(createReadStream('urls.txt')),
  dir: './public',
});
```

**`parseSitemap(stream)` becomes a loop.** For an array, use `await Array.fromAsync(readSitemap(stream))`.

**In TypeScript, the new imports need a current `moduleResolution`.** Set it to `node16`, `nodenext` or `bundler`. With `node10`, the compiler finds `sitemap` and not `sitemap/xml`.

**The compiler also finds more.** The `write()` method of a stream takes any object, and the new functions check each field.

- `Array.fromAsync()` needs `ESNext.Array` in the `lib` option.
- `changefreq` is one of seven words, so a variable of the type `string` doesn't fit. Give it the type `SitemapUrl['changefreq']`, with `SitemapUrl` from `sitemap/xml`.
- The compiler may miss a renamed field, such as `hreflang`, in an object that you build elsewhere. So also look for warnings when you run your code.

## Changes that raise no error

Check these after you change an import. The code still runs, but the output differs.

| Change | v10 function | New function |
| --- | --- | --- |
| A bad value, such as a priority of 7 | Written anyway, with a warning | Left out, with a warning. The page stays |
| A number given as a string, such as `view_count: '12'` from a database | Written | Left out, with a warning. Convert it with `Number()` |
| A video without a thumbnail, title or description | Written with empty tags, and a warning | The whole video is left out, with a warning. The page stays |
| A news entry without one of its fields | Written with empty tags, and a warning | The whole news entry is left out, with a warning. The page stays |
| An image without a `url` | Written as `https://example.com/undefined` | Left out, with a warning |
| An image, video or link address such as `images/a.jpg`, or one that starts with a space | Completed with `hostname`, without the space | Left out, with a warning. Without its thumbnail, the whole video goes. Start the address with `/` |
| A retired field, such as an image caption or a video price | Written | Left out and reported |
| A `lastmod` that JavaScript can't read, such as `soon` | Stops the run | Left out, with a warning |
| A `lastmod` that isn't on the calendar, such as `2026-02-30` | Written as March 2 | Left out, with a warning |
| A `lastmod` that only JavaScript reads, such as `Dec 1, 2026` or a number | Converted | Left out, with a warning. `2026-12-01 10:00:00` and HTTP dates are still converted |
| A page on another host | Written | Written, with one warning for each host |
| Reading more than 50,000 pages from one sitemap | Stops at 50,000, with a warning | Fails. To read more, raise `maxEntries` |
| Reading something that isn't a sitemap, such as a web page | An empty list, with warnings | Fails |
| `files` in the result of `writeSitemap()` | The index is first | The index is last. For its address, use `url` |
| A `lastmod` without a time, such as `2026-12-01`, `2026-12` or `2026` | Written with a time, as `2026-12-01T00:00:00.000Z` | Written as you gave it |
| A `lastmod` with a time and a zone, such as `2026-12-01T10:00:00+02:00` | Written in UTC with milliseconds, as `2026-12-01T08:00:00.000Z` | Written as you gave it |
| `priority: 0.75` | Rounded to `0.8` | Written as `0.75` |
| `priority: 1` | Written as `1.0` | Written as `1` |
| A list that fits in one sitemap, once moved from `simpleSitemapAndIndex()` or `SitemapAndIndexStream` | An index and `sitemap-0.xml` | Only `sitemap.xml`, with the pages and no index |
| Namespaces, such as `xmlns:image` | All four are on `<urlset>`, unless you turn them off | `<urlset>` has those that the first pages use. A later page that needs another has it on its own `<url>`. If you add elements to the finished XML, declare their namespace. If you search it for `<url>`, search for `</url>` |
| The index | No `<lastmod>` | `writeSitemap()` adds the newest `lastmod` in each sitemap. A site adds the date that you give each key |
| `simpleSitemapAndIndex()`, once moved to `writeSitemap()` | `sitemap-index.xml.gz`, also for one page | `sitemap.xml`, or `sitemap.xml.gz` with `gzip`. Resubmit the address, or redirect the old one |

`sitemap diff` compares the text of each date. So after you move an import, it lists every page whose `lastmod` is now written as you gave it.

## Addresses that become errors

A page with an unusable URL stops the run. To leave it out, pass `skipInvalid`. If every page of the run is unusable, it stops anyway. The v10 functions stop only for a URL that they can't read at all, such as `http://[bad`. They write the others, some with a warning.

v10 puts `hostname` in front of anything that isn't a full URL, so a mistake becomes a page. In the new functions, an entry's `url` must be a full `http://` or `https://` URL, or a path that starts with `/` or `./`.

| `url` | v10 function, with `https://example.com` | New function |
| --- | --- | --- |
| `''` | `https://example.com/` | Error |
| `'example.com/a'` | `https://example.com/example.com/a` | Error |
| `'https//typo'` | `https://example.com/https//typo` | Error |
| `'//cdn.example.com/a'` | `https://cdn.example.com/a` | Error. Write `https:` |
| `'/a\tb'`, with a tab or line break | `https://example.com/ab` | Error |
| `' /a'` or `' https://example.com/a'`, with a space in front | `https://example.com/a` | Error. Call `trim()` |
| `'mailto:a@example.com'`, `'ftp://example.com/a'` | Written, with a warning | Error |
| An address of 2,048 characters or more, once escaped | Written, with a warning | Error |
| `new URL('https://example.com/a')`, an object | `https://example.com/a` | Error. Pass its `href` |
| `'about'`, `'../up'`, `'?q=1'` | `https://example.com/about`, and so on | Error. Start it with `/` |

The last row is the one to look for, because v10 did what you meant. `hostname` can no longer contain a path such as `https://example.com/blog/`. Put the path in each entry, as in `/blog/a`. This also applies to GitHub Pages, where `https://user.github.io/repo/` becomes the hostname `https://user.github.io` and entries such as `/repo/a`.

## Options

The new functions throw a `TypeError` for each of these, and the message names the replacement.

| v10 option | Replacement |
| --- | --- |
| `level`, `logger` | `onIssue`. Like a logger, it can't make the run go on. To write nothing, pass `() => {}` |
| `errorHandler` | `skipInvalid: true` to go on, or throw from `onIssue` to be stricter |
| `logger` in `serveSitemap()`, for failed refreshes | `onRefreshError` |
| `publicBasePath`, `sitemapHostname` | `sitemapBase`, a path or a full URL |
| `lastmodDateOnly` | If it's `false`, delete it. If it's `true`, pass a date without a time, such as `date.toISOString().slice(0, 10)` |
| `xmlns` | Delete it. A sitemap declares the standard namespaces that its pages use. Custom namespaces and `xsi:schemaLocation` are gone |

`hostname`, `entries`, `dir`, `limit`, `gzip`, `signal`, `maxAge`, `timeout` and `xslUrl` don't change.

## Entry fields

A field in the first column is left out and reported to `onIssue`. The page stays. Two fields aren't reported, because they only changed how v10 works: `fullPrecisionPriority` and `lastmodrealtime`.

| v10 | New |
| --- | --- |
| `priority` or video `rating` as a string | A number |
| `family_friendly`, `requires_subscription`, `live` as `'yes'` or `'no'` | `true` or `false`, which the v10 functions also accept |
| `restriction: 'IE GB'` with `'restriction:relationship': 'deny'` | `restriction: { deny: ['IE', 'GB'] }` |
| `platform` with `'platform:relationship'` | `platform: { allow: ['web', 'tv'] }` |
| `'uploader:info'` | `uploader: { name, info }` |
| `links` with `hreflang` | `links` with `lang` |
| `lastmodISO` | `lastmod`, with the same value. If an entry has both, keep the value of `lastmodISO`, because v10 uses that one |
| `lastmodfile` | `lastmod`, with `(await stat(path)).mtime` |
| `lastmodrealtime` | Delete it |
| `fullPrecisionPriority` | Always on. Delete it |
| `expires`, `ampLink`, `androidLink` | Gone |
| Image `caption`, `title`, `geoLocation`, `license` | Gone. Google [retired them in 2022](https://developers.google.com/search/blog/2022/05/spring-cleaning-sitemap-extensions). Yandex [still documents them](https://yandex.com/support/images/en/sitemap-images) |
| News `access`, `genres`, `keywords`, `stock_tickers` | Gone |
| Video `category`, `gallery_loc`, `price`, `id`, their attributes, `'player_loc:autoplay'`, `'player_loc:allow_embed'` | Gone |

If you pass the current time as `lastmod`, leave it out instead. Every page then looks changed on each run, and Google uses `lastmod` only if it's [consistently accurate](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap).

Reading a sitemap and writing it back loses the fields that are gone. The reader reports each one it finds.

## CLI

In v11, the old flags work as before and print a note to standard error. Change the flags first in these scripts:

- **A script that fails** when anything is on standard error.
- **A script that sends standard error to the same file,** as `sitemap --gzip urls.txt > sitemap.xml.gz 2>&1` does. The note ends up in the file, and the file can't be read. Leave out `2>&1`.

| Old flags | New command |
| --- | --- |
| `sitemap < urls.txt`, `sitemap urls.txt` | `sitemap write urls.txt`. The old form also stays in v12 |
| `--parse a.xml` | `sitemap read a.xml`. Empty `img`, `video` and `links` lists are left out. It also reads an index, which the flag refuses |
| `--parse --single-line-json a.xml` | `sitemap read a.xml \| jq -sc .` |
| `--validate a.xml` | `sitemap check a.xml`, also for an index. It doesn't need `xmllint`, but it isn't a full schema check |
| `--index --index-base-url URL urls.txt` | `sitemap split urls.txt -H SITE --base URL -o FOLDER`. Leave out `--base` if `URL` is the root of the site. End `URL` with `/`: v10 drops what comes after the last `/`, so for `https://example.com/path` its files are at the root. The result goes in the folder, not to standard output. A short list gets one `sitemap.xml` and no index |
| `--prepend old.xml new.txt` | `sitemap write old.xml new.txt` |
| `--gzip urls.txt` | `sitemap write urls.txt --gzip`. `split` takes `--gzip` too. After `read`, write `\| gzip` |

The commands also differ from the flags in these ways:

- **Exit status 2** means that the command couldn't run, such as when a file is missing. The flags use 1.
- **A bad line** means no output at all. The flags print part of a sitemap. A line is bad if it has no usable URL. A bad value, such as a priority of 7, or a repeated URL is left out with a note.
- **An empty list** is an error. The flags write a sitemap without pages.
- **Every file you name** is read. The flags accept one.
- **A tab in a list** separates the URL from its `lastmod`. For the flags, it is an error.

## Every v10 export

| v10 name | Replacement | What to do |
| --- | --- | --- |
| `renderSitemap` | `renderSitemap` from `sitemap/xml` | Change the import. Same call. |
| `RenderSitemapOptions` | `renderSitemap` from `sitemap/xml` | The type is `Parameters<typeof renderSitemap>[0]`. |
| `SitemapOptions` | `SharedOptions` from `sitemap/xml` | See the option table. |
| `writeSitemap` | `writeSitemap` from `sitemap/files` | Change the import. Same call. |
| `WriteSitemapOptions` | `writeSitemap` from `sitemap/files` | The type is `Parameters<typeof writeSitemap>[0]`. |
| `SplitSitemapOptions` | `SplitOptions` from `sitemap/files` | See the option table. |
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
| `validateSMIOptions`, `validateURL`, `validatePath`, `validateLimit`, `validatePublicBasePath`, `validateXSLUrl`, `validators`, `isPriceType`, `isResolution`, `isValidChangeFreq`, `isValidYesNo`, `isAllowDeny` | `Issue` from `sitemap/xml` | Every function checks its input. To check data only, loop over `formatSitemap()` with `onIssue` and `skipInvalid`. |
| `NoURLError`, `NoConfigError`, `ChangeFreqInvalidError`, `PriorityInvalidError`, `InvalidVideoFormat`, `MissingVideoLocation`, `InvalidVideoDuration`, `InvalidVideoDescription`, `InvalidVideoRating`, `InvalidAttrValue`, `InvalidAttr`, `InvalidNewsFormat`, `InvalidNewsAccessValue`, `XMLLintUnavailable`, `InvalidVideoTitle`, `InvalidVideoViewCount`, `InvalidVideoTagCount`, `InvalidVideoCategory`, `InvalidVideoFamilyFriendly`, `InvalidVideoYesNo`, `InvalidFieldSize`, `InvalidLinkHreflang`, `InvalidVideoRestriction`, `InvalidVideoRestrictionRelationship`, `InvalidVideoPlatformRelationship`, `InvalidDate`, `InvalidVideoPriceType`, `InvalidVideoResolution`, `InvalidVideoPriceCurrency`, `EmptyStream`, `EmptySitemap`, `InvalidPathError`, `InvalidHostnameError`, `InvalidURLError`, `InvalidLimitError`, `InvalidPublicBasePathError`, `InvalidXSLUrlError`, `InvalidXMLAttributeNameError` | `Issue` from `sitemap/xml` | Bad data is an `Issue` with a `path`. A bad option is a `TypeError` or `RangeError`. |
