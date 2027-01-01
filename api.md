# API

The package has three entry points and a command line. To pick one, see the [README](README.md#pick-an-entry-point). For the functions that you import from `sitemap`, see the [API of v10](docs/api-v10.md) and the [migration guide](docs/migrating.md).

| Entry point | Functions |
| --- | --- |
| [`sitemap/xml`](#sitemapxml) | [`renderSitemap`](#rendersitemap), [`formatSitemap`](#formatsitemap), [`formatIndex`](#formatindex), [`readSitemap`](#readsitemap-and-readindex), [`readIndex`](#readsitemap-and-readindex), [`readSet`](#readset), [`readLines`](#readlines) |
| [`sitemap/files`](#sitemapfiles) | [`writeSitemap`](#writesitemap), [`serveSitemap`](#servesitemap), [`writeSite`](#writesite-and-writesiteindex), [`writeSiteIndex`](#writesite-and-writesiteindex) |
| [`sitemap/site`](#sitemapsite) | [`defineSitemap`](#definesitemap), [`byId`](#byid), [`nodeHandler`](#nodehandler) |

These have the same rules everywhere: [entries](#entries), [shared options](#shared-options) and [problems in the data](#problems-in-the-data). The [command line](#command-line) follows them too.

## Entries

An entry is a page: a string with its address, or an object with a `url`. An address is a full `http://` or `https://` URL. With `hostname`, it can also be a path that starts with `/` or `./`. That is true for every address in an entry, such as an image.

| Field | Type | Notes |
| --- | --- | --- |
| `url` | string | Required. Shorter than 2,048 characters after escaping |
| `lastmod` | [date](#dates) | When the page last changed in a way that matters. Leave it out if you don't know. Google uses it only if it is consistently accurate |
| `img` | string, `{ url }`, or a list of them | At most 1,000 |
| `video` | [`Video`](#video), or a list of them | |
| `news` | [`News`](#news) | At most 1,000 entries with news in one sitemap. To split there, pass `limit: 1000` |
| `links` | list of `{ lang, url }` or `{ media, url }` | Every language version of the page, itself included, or its separate mobile page |
| `changefreq` | `'always'`, `'hourly'`, `'daily'`, `'weekly'`, `'monthly'`, `'yearly'` or `'never'` | Google and Bing ignore it |
| `priority` | number from 0 to 1 | Google and Bing ignore it |

### Dates

A date is a string such as `'2026-12-01'` or `'2026-12-01T10:00:00Z'`, or an object that prints one, such as a `Date` or a `Temporal` value. Two other forms are converted: `2026-12-01 10:00:00`, as databases print it, and `Tue, 01 Dec 2026 10:00:00 GMT`, as HTTP headers do. A time without a zone is in the time zone of the computer.

### Video

Without a usable `thumbnail_loc`, `title` or `description`, the whole video is left out.

| Field | Type | Notes |
| --- | --- | --- |
| `thumbnail_loc` | address | Required |
| `title` | string | Required. A warning past 100 characters |
| `description` | string | Required. A warning past 2,048 characters |
| `content_loc`, `player_loc` | address | The video file and the player. Google needs one of them |
| `duration` | number | Whole seconds, from 1 to 28,800 |
| `publication_date`, `expiration_date` | [date](#dates) | |
| `rating` | number from 0 to 5 | |
| `view_count` | whole number | |
| `family_friendly`, `requires_subscription`, `live` | boolean | |
| `restriction` | `{ allow: ['DE'] }` or `{ deny: ['DE'] }` | Two-letter country codes |
| `platform` | `{ allow: ['web'] }` or `{ deny: ['tv'] }` | `web`, `mobile` and `tv` |
| `uploader` | string, or `{ name, info }` | `info` is the address of a page about the uploader |
| `tag` | string, or a list of them | At most 32 |

### News

All fields are required. Without one of them, the news entry is left out, and the page stays.

| Field | Type | Notes |
| --- | --- | --- |
| `publication` | `{ name, language }` | The name as it is on news.google.com, and a language code such as `en` |
| `publication_date` | [date](#dates) | Google takes articles from the last two days |
| `title` | string | |

## Shared options

Every function that writes takes these.

| Option | Type | Notes |
| --- | --- | --- |
| `hostname` | string | The address of the site, such as `https://example.com`. Required, except for `formatSitemap` and `formatIndex` |
| `onIssue` | function | Gets each [problem](#problems-in-the-data). The default is `console.warn` |
| `skipInvalid` | boolean | Leave out pages with an unusable address, and go on. The default is `false` |
| `xslUrl` | string | The address of a stylesheet for people who open the sitemap in a browser |

Functions that make a set of sitemaps also take `sitemapBase`: the folder that people get the files from. It is a path on `hostname`, or a full URL on another host. The default is `/`, which is the best choice, because crawlers accept the others only after one more step. The result tells you which one:

| `sitemapBase` | `needs` | What to do |
| --- | --- | --- |
| `/` | `'nothing'` | Nothing |
| `https://cdn.example.com/` | `'robots.txt'` | Add `robotsTxt` to the `robots.txt` of `hostname` |
| `/maps/` | `'search-console'` | Submit `url` in Google Search Console, unless every page is under `/maps/` |

`url`, `robotsTxt` and `needs` are in the result of `writeSitemap`, `writeSite` and `writeSiteIndex`, and in `site.submission`.

## Problems in the data

An `Issue` says what happened to the data. It has `effect`, `path`, `message`, and if they are known, `url` and `line`.

| `effect` | What happened |
| --- | --- |
| `entry-dropped` | The page isn't in the output, because its address is unusable |
| `value-dropped` | The page is there without the value in `path`, such as `video[0]` |
| `unsupported` | The page is there without a value that is valid, but that this package doesn't handle |
| `warning` | Everything is there, but a search engine may object |

- When you write, a page with an unusable address stops the run with a `TypeError`. To go on without it, pass `skipInvalid`. If every page is unusable, the run stops anyway.
- When you read a sitemap, reading goes on after bad data. It stops if the XML can't be parsed, or if the document isn't a sitemap.
- `onIssue` doesn't decide whether to go on. To be stricter, throw in it. The error that you throw is the one that you get back.

## `sitemap/xml`

Converts between entries and XML. It loads no Node.js modules, so it also runs on Workers, Bun and Deno.

### `renderSitemap`

Returns one sitemap as a string. Takes the [shared options](#shared-options), `signal`, and `entries`: a list, or a function that returns one. A list is anything that you can loop over with `for await`. It rejects with a `RangeError` past 50,000 entries or 50 MB.

```js
import { renderSitemap } from 'sitemap/xml';

const xml = await renderSitemap({
  hostname: 'https://example.com',
  entries: ['/', { url: '/blog', lastmod: '2026-12-01' }],
});
```

### `formatSitemap`

`formatSitemap(entries, options)` returns one sitemap as chunks of text, for a `for await` loop or `pipeline()`. Without `hostname`, every address must be a full URL.

```js
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { formatSitemap } from 'sitemap/xml';

await pipeline(
  formatSitemap(['/', '/about'], { hostname: 'https://example.com' }),
  createWriteStream('sitemap.xml')
);
```

### `formatIndex`

`formatIndex(sitemaps, options)` does the same for an index. Each item is the address of a sitemap, or `{ url, lastmod }`.

### `readSitemap` and `readIndex`

`readSitemap(source, options)` gives each page of a sitemap, and `readIndex(source, options)` gives each `{ url, lastmod }` of an index. `source` is text, or chunks of it, such as a file stream or the body of a `fetch` response. They detect gzip. A path isn't a source, so open the file first.

```js
import { createReadStream } from 'node:fs';
import { readSitemap } from 'sitemap/xml';

for await (const page of readSitemap(createReadStream('sitemap.xml'))) {
  console.log(page.url, page.lastmod);
}
```

| Option | Notes |
| --- | --- |
| `onIssue` | Gets each [problem](#problems-in-the-data) |
| `onLine` | Gets the line on which an entry starts, right before you get that entry |
| `maxEntries` | Fails with a `RangeError` past this many entries. The default is 50,000 |
| `signal` | An `AbortSignal` |

You can write each page back as it is. `img`, `video` and `links` are always lists.

### `readSet`

`readSet(url, open, options)` gives the pages of every sitemap in an index, or of one sitemap. `open` gets each address and returns its source. To skip one, return `undefined`. The package makes no requests by itself. See the [example](examples/read-website.js).

### `readLines`

`readLines(source, options)` gives the entries of a text file with one entry per line. A line is a URL, or a URL, a tab and a date, or a JSON object:

```text
https://example.com/
https://example.com/about	2026-12-01
{"url":"https://example.com/blog","lastmod":"2026-12-02"}
```

It stops at a line that it can't read, unless you pass `skipInvalid`.

## `sitemap/files`

Writes files to a folder or to storage.

### `writeSitemap`

Writes one list. If it fits in one file, that file is `sitemap.xml`. If not, `sitemap.xml` is an index of `sitemap-0.xml`, `sitemap-1.xml` and so on. Put the oldest pages first, so that a new page changes only the last file.

```js
import { writeSitemap } from 'sitemap/files';

async function* products() {
  for (let id = 1; id <= 100_000; id++) yield { url: `/product/${id}` };
}

const { url, files, count } = await writeSitemap({
  hostname: 'https://example.com',
  entries: products,
  dir: './public',
});
```

It takes the [shared options](#shared-options), `entries`, `sitemapBase`, `signal`, and:

| Option | Notes |
| --- | --- |
| `dir` | The folder. Files move into place only after all of them are complete, and a file that would stay the same isn't touched |
| `write` | In place of `dir`, a function that stores one file: `write(name, content, { contentType })`. `content` is bytes. Files arrive one at a time, with the index last |
| `limit` | Entries in one sitemap. The default is 45,000 |
| `maxBytes` | Bytes of XML in one sitemap, before compression. The default is 50 MB |
| `gzip` | Compress each file, and add `.gz` to its name. You then submit `/sitemap.xml.gz` |

The result has `url`, `robotsTxt`, `needs`, `count` and `files`, with the index last.

### `serveSitemap`

Returns a handler for Express or `http.createServer()` that answers `/sitemap.xml` with one list. It keeps the files in a temporary folder, so use it for a server that runs as one process. For several servers or a serverless host, use [`defineSitemap`](#definesitemap). See the [example](examples/express.js).

It takes the [shared options](#shared-options), `sitemapBase`, `limit`, `maxBytes`, and:

| Option | Notes |
| --- | --- |
| `entries` | An array, or a function that returns a list, because each refresh reads it again |
| `maxAge` | Seconds before the next request starts a refresh in the background. The default is 3,600 |
| `timeout` | Seconds that one refresh may take. The default is 600 |
| `onRefreshError` | Gets the error of a failed refresh. Visitors still get the last copy. The default is `console.error` |

#### One process only

The handler splits one snapshot of `entries` by position, and refreshes it in the background, so it fits one long-running process:

- **Several replicas disagree.** Each one splits its own snapshot, so one new page can move the URLs of every later sitemap. A crawl that reaches different replicas can miss URLs, get others twice, or get a 404 for a sitemap the index listed.
- **A frozen process can't refresh.** AWS Lambda [freezes the process](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html) after the response. A refresh that is still running waits until a later request reuses the process, and is lost if none does, so visitors can keep getting an old copy.
- **The first request after a cold start reads every entry**, even for a `HEAD` request or a sitemap that does not exist.

For those, use [`defineSitemap`](#definesitemap). With [`byId`](#byid), each sitemap has a fixed range of page IDs, so that a new page never moves another sitemap's URLs and one request reads one range. To write such a handler yourself, see [examples/stateless-sitemap.mjs](examples/stateless-sitemap.mjs), which includes a wrapper for a Lambda function URL. Lambda limits a buffered response to [6 MB](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html), which 45,000 entries with one image each can exceed. Neither keeps a copy, so put a cache, such as a CDN, in front.

### `writeSite` and `writeSiteIndex`

`writeSite(site, options)` writes the sitemaps of [`defineSitemap`](#definesitemap) and their index. It takes `dir` or `write`, and `signal`.

To divide the work between jobs, pass `part`. `'2/8'` is the second of eight jobs. Then give the `files` of all jobs to `writeSiteIndex`, which writes the index of those:

```js
import { writeSite, writeSiteIndex } from 'sitemap/files';
import { defineSitemap } from 'sitemap/site';

const site = defineSitemap({
  hostname: 'https://example.com',
  sitemaps: { pages: ['/'], blog: ['/blog'] },
});

const first = await writeSite(site, { dir: './public', part: '1/2' });
const second = await writeSite(site, { dir: './public', part: '2/2' });
await writeSiteIndex(site, {
  dir: './public',
  files: [...first.files, ...second.files],
});
```

## `sitemap/site`

Describes a set of sitemaps that a server, a build and the command line can all use. It keeps nothing between requests.

### `defineSitemap`

```js
import { defineSitemap } from 'sitemap/site';

export default defineSitemap({
  hostname: 'https://example.com',
  sitemaps: {
    pages: ['/', '/about'],
    news: { maxAge: 300, entries: async () => ['/news/today'] },
  },
});
```

It takes the [shared options](#shared-options), `sitemapBase`, and:

| Option | Notes |
| --- | --- |
| `sitemaps` | A name for each sitemap, with a list, a function that returns one, or an object with the fields below |
| `maxAge` | Seconds that a CDN or browser may reuse a response. The default is 3,600 |
| `maxBytes` | Bytes of XML in one sitemap. Set it to the response limit of your host, to find a large one in a build. The default is 50 MB |

An object describes one sitemap, `/sitemap-<name>.xml`, or with `keys`, one for each key, `/sitemap-<name>.<key>.xml`:

| Field | Notes |
| --- | --- |
| `entries` | The pages. With `keys`, a function that gets the key. The key comes from the address of a request, so don't trust it. No pages, or `undefined`, is a 404 |
| `keys` | A function that returns a list of `{ key, lastmod }`. It runs for the index and for builds. A key must never change for a page. A good one is the month when you added the page |
| `version` | With `keys`, a function that gets the key and returns a string that changes with the pages. A repeat request then gets a 304 without reading them |
| `maxAge` | Overrides the `maxAge` of the site |

The result is a site:

| Property | Notes |
| --- | --- |
| `fetch(request)` | Answers `/sitemap.xml`, which is always an index, and each sitemap in it. Anything else is a 404. It is a plain function, so you can export it as `GET` in Next.js. The site is also a valid default export for Workers, Bun and Deno |
| `submission` | The `url`, `robotsTxt` and `needs` of the [shared options](#shared-options) |
| `sitemaps(part)`, `index(names)` | Low level: the XML in chunks. To store it, use [`writeSite`](#writesite-and-writesiteindex) |

One sitemap holds at most 50,000 entries. Past that, the request or the build fails and names the sitemap.

### `byId`

Makes the `keys` and `entries` for pages with IDs that count up. Each sitemap has a range of 5,000 IDs, which a database can fetch by its primary key. For other IDs, such as UUIDs, use the month with `keys`.

```js
import { byId, defineSitemap } from 'sitemap/site';
import * as db from './db.js';

export default defineSitemap({
  hostname: 'https://example.com',
  sitemaps: {
    products: byId({
      // SELECT id / $1 AS n, max(changed) AS lastmod FROM product GROUP BY 1
      groups: (size) => db.productGroups(size),
      // SELECT id, changed FROM product WHERE id BETWEEN $1 AND $2
      entries: ({ first, last }) => db.products(first, last),
    }),
  },
});
```

To change the number of IDs, pass `size`, at most 50,000. Don't change it later, because pages would move to other sitemaps.

### `nodeHandler`

`nodeHandler(site)` returns a handler for `http.createServer()` or Express: `app.use(nodeHandler(site))`. See the [example](examples/site/server.ts).

## Command line

| Command | What it does |
| --- | --- |
| `write` | Turns a list of URLs into a sitemap, or joins several |
| `read` | Prints each page as one line of JSON |
| `check` | Lists the problems |
| `diff` | Compares the pages of two sitemaps or lists |
| `split` | Turns a long list into sitemaps and an index |
| `build` | Writes the sitemaps that `sitemap.config.ts` describes |
| `serve` | Serves them on this computer |

For the options of a command, run `npx sitemap write --help`. A command reads files, or standard input if there is no file or the file is `-`. A list has the format of [`readLines`](#readlines). The exit status is 0 if all is fine, 1 for a problem in the data or a difference, and 2 if the command couldn't run.

```sh
# Add a page to a sitemap, in place
echo https://example.com/new | npx sitemap write sitemap.xml - -o sitemap.xml

# Remove pages
npx sitemap read sitemap.xml | grep -vF /old/ | npx sitemap write -o sitemap.xml

# Mark each problem in a GitHub pull request
npx sitemap check -H https://example.com --format github public/sitemap.xml

# Build a large site in two jobs, and then the index
npx sitemap build -o public --part 1/2 > part-1.txt
npx sitemap build -o public --part 2/2 > part-2.txt
npx sitemap build -o public --finish part-1.txt part-2.txt
```
