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

Start each JSON object with `{` in the first column. Don't add blank lines or
wrap the entries in a JSON array. If you already have an array, convert it to
lines first, e.g. `jq -cr '.[]' entries.json | npx sitemap`.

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

A sitemap can hold at most 50,000 URLs. `sitemap` exits with code 1 when its input exceeds that limit. With `--prepend`, the existing entries count too. For more, use [`writeSitemap`](#write-more-than-50000-urls), `SitemapAndIndexStream`, or the CLI's `--index` option. `--index` ignores `--prepend`, so its input must list every URL, including the existing ones.

## Control each step with streams

The functions above cover most uses. To choose where each file goes, or to put your own streams in between, use the stream classes. Connect them with `pipeline()`, which reports errors from every stream. `.pipe()` doesn't.

```js
import { createReadStream, createWriteStream } from 'fs'
import { resolve } from 'path'
import { createGzip } from 'zlib'
import { Readable, pipeline } from 'stream'
import { SitemapAndIndexStream, SitemapStream, lineSeparatedURLsToSitemapOptions } from 'sitemap'

const sms = new SitemapAndIndexStream({
  limit: 50000, // defaults to 45000
  lastmodDateOnly: false, // print date not time
  // SitemapAndIndexStream will call this user provided function every time
  // it needs to create a new sitemap file. You merely need to return a stream
  // for it to write the sitemap urls to and the expected url where that sitemap will be hosted
  getSitemapStream: (i) => {
    const sitemapStream = new SitemapStream({ hostname: 'https://example.com' });
    // if your server automatically serves sitemap.xml.gz when requesting sitemap.xml leave this line be
    // otherwise you will need to add .gz here and remove it a couple lines below so that both the index 
    // and the actual file have a .gz extension
    const path = `./sitemap-${i}.xml`; 

    const ws = createWriteStream(resolve(path + '.gz')); // write it to sitemap-NUMBER.xml
    // Use pipeline() rather than pipe() so a gzip failure also fails ws,
    // which SitemapAndIndexStream watches. Passing the error on to sms also
    // reports a failure that comes after sms stopped watching ws.
    pipeline(sitemapStream, createGzip(), ws, (err) => { // compress the output of the sitemap
      if (err) sms.destroy(err);
    });

    return [new URL(path, 'https://example.com/subdir/').toString(), sitemapStream, ws];
  },
});

// when reading from a file
lineSeparatedURLsToSitemapOptions(
  createReadStream('./your-data.json.txt')
)
.pipe(sms)
.pipe(createGzip())
.pipe(createWriteStream(resolve('./sitemap-index.xml.gz')));

// or reading straight from an in-memory array
sms
.pipe(createGzip())
.pipe(createWriteStream(resolve('./sitemap-index.xml.gz')));

const arrayOfSitemapItems = [{ url: '/page-1/', changefreq: 'daily'}, ...]
Readable.from(arrayOfSitemapItems).pipe(sms)
// or
arrayOfSitemapItems.forEach(item => sms.write(item))
sms.end() // necessary to let it know you've got nothing else to write
```

### Options you can pass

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
      description: 'This is a video'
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
