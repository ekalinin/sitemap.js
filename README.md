# sitemap ![MIT License](https://img.shields.io/npm/l/sitemap)[![Build Status](https://github.com/ekalinin/sitemap.js/workflows/Node%20CI/badge.svg)](https://github.com/ekalinin/sitemap.js/actions)![Monthly Downloads](https://img.shields.io/npm/dm/sitemap)

**sitemap** is a high-level streaming sitemap-generating library/CLI that
makes creating [sitemap XML](http://www.sitemaps.org/) files easy. [What is a sitemap?](https://support.google.com/webmasters/answer/156184?hl=en&ref_topic=4581190)

## Table of Contents

- [Installation](#installation)
- [Generate a sitemap](#generate-a-sitemap)
  - [From the CLI](#cli-input-formats)
  - [From an array](#generate-a-sitemap-from-an-array)
  - [From Express](#serve-a-sitemap-from-express)
  - [More than 50,000 URLs](#write-more-than-50000-urls)
  - [Append to an existing sitemap](#append-to-an-existing-sitemap)
  - [Add URLs to a set of sitemaps](#add-urls-to-a-set-of-sitemaps)
- [Control each step with streams](#control-each-step-with-streams)
- [Options you can pass](#options-you-can-pass)
- [Examples](#examples)
- [API](#api)
- [Maintainers](#maintainers)
- [License](#license)

## Installation

```sh
npm install --save sitemap
```

Requires Node.js >= 22.22.1. This package is **ESM-only** — it no longer ships a
CommonJS build. Load it with `import`; `require('sitemap')` works only on Node
versions with built-in `require(esm)` support, which needs 22.12 or later;
the minimum is 22.22.1 to match the toolchain used to develop it.

## Generate a sitemap

Pick the function for where the sitemap goes. One sitemap holds at most 50,000 URLs and 50 MB of XML:

| You want | Call | Past those limits | Gzip |
| --- | --- | --- | --- |
| A string | [`renderSitemap()`](#generate-a-sitemap-from-an-array) | Rejects with a `RangeError` | No |
| A route on your server | [`serveSitemap()`](#serve-a-sitemap-from-express) | Splits and adds an index | For clients that accept it |
| Files on disk | [`writeSitemap()`](#write-more-than-50000-urls) | Splits and adds an index | With `gzip: true` |

All three need `hostname` and `entries`, and share the [same options](./api.md#shared-options). To generate a sitemap without writing code, use the CLI:

```sh
npx sitemap < listofurls.txt # `npx sitemap -h` for more examples and a list of options.
```

### CLI input formats

Pass a filename or pipe in one entry per line (LF or CRLF). An entry can be an
absolute URL or a [sitemap item](./api.md#sitemap-item-options) as a JSON object.
You can mix both in one file:

```text
https://example.com/
{"url":"https://example.com/news","changefreq":"daily"}
```

The CLI skips blank lines and trims whitespace around each entry. It doesn't
read tab-separated columns: a tab inside a URL is an error. Write each
JSON object on its own line. If you already have an array, convert it to lines
first, e.g. `jq -cr '.[]' entries.json | npx sitemap`.

`npx sitemap --parse sitemap.xml` writes one JSON object per line, so you can
feed its output back into the CLI. Add `--single-line-json` to get one JSON
array instead.

### Generate a sitemap from an array

```js
import { renderSitemap } from 'sitemap';

const xml = await renderSitemap({
  hostname: 'https://example.com',
  entries: ['/', '/about', { url: '/blog', changefreq: 'daily', priority: 0.7 }],
});

console.log(xml);
```

### Serve a sitemap from Express

```js
import express from 'express';
import { serveSitemap } from 'sitemap';

const app = express();

app.use(
  serveSitemap({
    hostname: 'https://example.com',
    entries: async () => ['/', '/about', { url: '/blog', changefreq: 'daily', priority: 0.7 }],
  })
);

app.listen(process.env.PORT ?? 3000);
```

Your sitemap is at `/sitemap.xml`. The first request generates it, and later requests read the saved copy. After `maxAge` seconds (3600 by default), the next request starts a refresh in the background. If `entries` fails during a refresh, visitors keep getting the last good copy.

### Write more than 50,000 URLs

Pass anything you can loop over with `for await` that yields URLs, paths, or objects with a `url`, such as a database cursor. To read URLs from a text file, see [writeSitemap](./api.md#writesitemap). Entries are read as the files are written, so memory use stays flat.

```js
import { writeSitemap } from 'sitemap';

async function* products() {
  for (let id = 1; id <= 120_000; id++) yield { url: `/product/${id}` };
}

const { url, files, count } = await writeSitemap({
  hostname: 'https://example.com',
  entries: products(),
  dir: './public',
});

console.log(`${count} URLs in ${files.length} files. Submit ${url}`);
```

The address to submit is always `/sitemap.xml`, or `/sitemap.xml.gz` if you set `gzip: true`. If the entries fit in one file, that file is the sitemap. If there are more than 45,000, or more than 50 MB of XML, it is an index of `sitemap-0.xml`, `sitemap-1.xml`, and so on. `serveSitemap()` follows the same rule.

If the sitemaps are hosted on a different host than the pages, such as a CDN, pass `sitemapHostname`. It changes the URLs in the index and the `url` to submit, together with `publicBasePath`. Page URLs still use `hostname`. See Google's rules for [cross-site submission](https://developers.google.com/search/docs/crawling-indexing/sitemaps/large-sitemaps).

When the promise resolves, every file is complete. If it rejects because an entry or the source failed, the files from your last successful run are unchanged.

### Append to an existing sitemap

Use the CLI's `--prepend` option to append URLs to an existing sitemap. Put the new URLs in a file, one per line:

```sh
npx sitemap --prepend ./sitemap.xml < ./new-urls.txt > ./sitemap.updated.xml
```

Don't redirect the output to the input file (`> ./sitemap.xml`): the shell empties the file before `sitemap` reads it. Write to a separate file and replace the original only after the command succeeds.

To append in code, stream the existing entries first, then yield the new ones, and write the result to a new file:

```js
import { createReadStream, createWriteStream } from 'node:fs'
import { compose } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  ErrorLevel,
  LIMITS,
  SitemapStream,
  XMLToSitemapItemStream,
} from 'sitemap'

const newEntries = [{ url: 'https://example.com/new-page' }]

async function* entries() {
  let count = newEntries.length
  for await (const entry of compose(
    createReadStream('./sitemap.xml'),
    new XMLToSitemapItemStream({ level: ErrorLevel.THROW })
  )) {
    count++
    yield entry
  }
  if (count > LIMITS.MAX_SITEMAP_ITEM_LIMIT) {
    throw new Error('Too many URLs for one sitemap')
  }
  yield* newEntries
}

await pipeline(
  entries(),
  new SitemapStream(),
  createWriteStream('./sitemap.updated.xml')
)
```

A sitemap can hold at most 50,000 URLs. Without `--index`, `sitemap` exits with code 1 when its input exceeds that limit. With `--prepend`, the existing entries count too. For more, use [`writeSitemap`](#write-more-than-50000-urls), `SitemapAndIndexStream`, or the CLI's `--index` option. `--index` ignores `--prepend`, so its input must list every URL, including the existing ones.

### Add URLs to a set of sitemaps

If you already have several sitemaps and an index, [examples/add-urls.js](./examples/add-urls.js) adds URLs without writing the whole set again. It fills the last sitemap, up to 45,000 URLs or 50 MB, then starts new ones. On the first run, it creates the set. To put fewer URLs in each sitemap, pass the number as the third argument.

Set `hostname` at the top of the file. Then pass the folder, and a file with one new URL per line:

```sh
node add-urls.js ./public ./new-urls.txt
```

The example has these limits:

- It adds URLs. It doesn't change or remove existing URLs, and it doesn't detect duplicates.
- You must not run it in two processes at once on the same folder. The URLs that one process adds can be lost.
- The files must be uncompressed and named `sitemap-0.xml`, `sitemap-1.xml`, and so on. `sitemap-index.xml` must list all of them in that order, or the example stops. `writeSitemap()` names its index `sitemap.xml`, so change `indexName` in the example to add to those files.
- When it rewrites the last sitemap and the index, it drops comments and the link to a stylesheet, and writes `<lastmod>` and `<expires>` in UTC. In the last sitemap, it also drops an invalid `<changefreq>`, `<mobile:mobile>`, the `title` and `type` of an `<xhtml:link>`, and an empty `<video:price>`, `<video:restriction>`, or `<video:platform>` without attributes. It keeps only the last of several `<video:price>` or `<video:id>` elements that isn't empty, and of several `<xhtml:link>` elements that are `amphtml`, or `alternate` without `hreflang` or `media`. It also changes the `type` of `<video:id>` to `url`, and rounds `<priority>` to one decimal place. It logs a warning for only some of these.

If reading or writing fails, the existing files are unchanged. If you stop the example, for example with Ctrl+C, it can leave a folder whose name starts with `.add-urls-`. Delete that folder before you publish the files.

After every new file is written, the example moves them into place one at a time, with the index last. If a move fails, every existing URL is still listed, but two things may be left behind: some of the new URLs in the last sitemap, and new sitemaps that the index doesn't list. Before you run the example again, delete every numbered sitemap that the index doesn't list. If there is no index yet, delete them all. If you then add the same URLs, some of them may appear twice.

For larger systems, see [streaming-sitemaps](https://github.com/shutterstock/streaming-sitemaps).

## Control each step with streams

The functions above cover most uses. To choose where each file goes, or to put your own streams in between, use the stream classes. Connect them with `pipeline()`, which reports errors from every stream. `.pipe()` doesn't.

`SitemapAndIndexStream` calls `getSitemapStream` each time it needs a new sitemap. Return the URL to list in the index, the `SitemapStream`, and the stream that writes the file:

```js
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SitemapAndIndexStream, SitemapStream } from 'sitemap';

function* products() {
  for (let id = 1; id <= 120_000; id++) yield { url: `/product/${id}` };
}

const files = ['./sitemap-index.xml'];

const sms = new SitemapAndIndexStream({
  limit: 50000, // defaults to 45000
  getSitemapStream: (i) => {
    const path = `./sitemap-${i}.xml`;
    const sitemapStream = new SitemapStream({ hostname: 'https://example.com' });
    const ws = createWriteStream(path);
    pipeline(sitemapStream, ws).catch((err) => sms.destroy(err));
    files.push(path);
    return [new URL(path, 'https://example.com/').toString(), sitemapStream, ws];
  },
});

try {
  await pipeline(
    Readable.from(products()), // or an array, or a stream of items
    sms,
    createWriteStream('./sitemap-index.xml')
  );
  console.log('Ready to upload', files); // upload the files here
} catch (err) {
  console.error('Some files are missing or incomplete', err);
  process.exitCode = 1;
}
```

Read or upload the files only after the awaited `pipeline()` resolves. If you write to the stream yourself, `end()` returns before the files are written.

Give `pipeline()` one source for all the items, instead of calling `write()` for each item. `pipeline()` reads more items only when the files can keep up. A loop of `write()` calls puts every item in memory at once, unless you wait for `'drain'` each time `write()` returns `false`.

To compress the files, put `createGzip()` before each write stream. Still return the write stream, not the gzip stream, so that `SitemapAndIndexStream` waits for the file:

```js
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { SitemapAndIndexStream, SitemapStream } from 'sitemap';

function* products() {
  for (let id = 1; id <= 120_000; id++) yield { url: `/product/${id}` };
}

const files = ['./sitemap-index.xml.gz'];

const sms = new SitemapAndIndexStream({
  limit: 50000,
  getSitemapStream: (i) => {
    const path = `./sitemap-${i}.xml.gz`;
    const sitemapStream = new SitemapStream({ hostname: 'https://example.com' });
    const ws = createWriteStream(path);
    // With pipeline(), a gzip failure also fails ws. With .pipe(), it doesn't.
    pipeline(sitemapStream, createGzip(), ws).catch((err) => sms.destroy(err));
    files.push(path);
    return [new URL(path, 'https://example.com/').toString(), sitemapStream, ws];
  },
});

try {
  await pipeline(
    Readable.from(products()),
    sms,
    createGzip(),
    createWriteStream('./sitemap-index.xml.gz')
  );
  console.log('Ready to upload', files); // upload the files here
} catch (err) {
  console.error('Some files are missing or incomplete', err);
  process.exitCode = 1;
}
```

To read the items from a text file, see [SitemapAndIndexStream](./api.md#sitemapandindexstream).

### Options you can pass

This example calls `write()` for each item. Do that only for a small number of items. For more, [use `pipeline()`](#control-each-step-with-streams).

```js
import { SitemapStream, streamToPromise } from 'sitemap'

const smStream = new SitemapStream({
  hostname: 'http://www.mywebsite.com',
  xslUrl: "https://example.com/style.xsl",
  lastmodDateOnly: false, // print date not time
  xmlns: { // trim the xml namespace
    news: true, // flip to false to declare the news namespace only on items that use it
    xhtml: true,
    image: true,
    video: true,
    custom: [
      'xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9 http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd"',
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    ],
  }
 })
// coalesce stream to value
// alternatively you can pipe to another stream
streamToPromise(smStream).then(console.log)

smStream.write({
  url: '/page1',
  lastmod: '2026-12-01', // Use the date of the last significant change to the page
  changefreq: 'weekly', // Google and Bing ignore changefreq and priority
  priority: 0.8,
})

// each sitemap entry supports many options
// For details, including which fields search engines ignore, see
// [Sitemap Item Options](./api.md#sitemap-item-options)
smStream.write({
  url: 'http://test.com/page-1/',
  img: [
    {
      url: 'http://test.com/img1.jpg',
      caption: 'An image',
      title: 'The Title of Image One',
      geoLocation: 'London, United Kingdom',
      license: 'https://creativecommons.org/licenses/by/4.0/'
    },
    {
      url: 'http://test.com/img2.jpg',
      caption: 'Another image',
      title: 'The Title of Image Two',
      geoLocation: 'London, United Kingdom',
      license: 'https://creativecommons.org/licenses/by/4.0/'
    }
  ],
  video: [
    {
      thumbnail_loc: 'http://test.com/tmbn1.jpg',
      title: 'A video title',
      description: 'This is a video',
      content_loc: 'http://test.com/video1.mp4'
    },
    {
      thumbnail_loc: 'http://test.com/tmbn2.jpg',
      title: 'A video with an attribute',
      description: 'This is another video',
      'player_loc': 'http://www.example.com/videoplayer.mp4?video=123',
      'player_loc:autoplay': 'ap=1',
      'player_loc:allow_embed': 'yes'
    }
  ],
  links: [
    { lang: 'en', url: 'http://test.com/page-1/' },
    { lang: 'ja', url: 'http://test.com/page-1/ja/' }
  ],
  androidLink: 'android-app://com.company.test/page-1/',
  news: {
    publication: {
      name: 'The Example Times',
      language: 'en'
    },
    genres: 'PressRelease, Blog',
    publication_date: '2008-12-23',
    title: 'Companies A, B in Merger Talks',
    keywords: 'business, merger, acquisition, A, B',
    stock_tickers: 'NASDAQ:A, NASDAQ:B'
  }
})
// indicate there is nothing left to write
smStream.end()
```

## Filtering sitemap entries during parsing

You can filter or delete items from a sitemap while parsing by piping through a custom Transform stream. This is useful when you want to selectively process only certain URLs from an existing sitemap.

```js
import { createReadStream } from 'fs'
import { Transform } from 'stream'
import { XMLToSitemapItemStream } from 'sitemap'

// Create a filter that only keeps certain URLs
const filterStream = new Transform({
  objectMode: true,
  transform(item, encoding, callback) {
    // Only keep URLs containing '/blog/'
    if (item.url.includes('/blog/')) {
      callback(undefined, item)  // Keep this item
    } else {
      callback()  // Skip this item (effectively "deleting" it)
    }
  }
})

// Parse and filter
createReadStream('./sitemap.xml')
  .pipe(new XMLToSitemapItemStream())
  .pipe(filterStream)
  .on('data', (item) => {
    console.log('Filtered URL:', item.url)
  })
```

You can also chain multiple filters together, filter based on priority/changefreq, or use the filtered results to generate a new sitemap. See [examples/filter-sitemap.js](./examples/filter-sitemap.js) for more filtering patterns.

## Examples

For more examples see the [examples directory](./examples/)

## API

Full API docs can be found [here](./api.md)

## Maintainers

- [@ekalinin](https://github.com/ekalinin)
- [@derduher](https://github.com/derduher)

## License

See [LICENSE](https://github.com/ekalinin/sitemap.js/blob/master/LICENSE) file.
