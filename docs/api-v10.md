# API of v10

This page is about the functions that you import from `sitemap`. They work in v11, and v12 removes them. For new code, use the [API of v11](../api.md). To move, read the [migration guide](migrating.md).

- [renderSitemap](#rendersitemap)
- [writeSitemap](#writesitemap)
- [serveSitemap](#servesitemap)
- [Shared options](#shared-options)
- [SitemapStream](#sitemapstream)
- [XMLToSitemapItemStream](#xmltositemapitemstream)
- [SitemapAndIndexStream](#sitemapandindexstream)
- [simpleSitemapAndIndex](#simplesitemapandindex)
- [SitemapIndexStream](#sitemapindexstream)
- [xmlLint](#xmllint)
- [parseSitemap](#parsesitemap)
- [XMLToSitemapIndexStream](#xmltositemapindexstream)
- [parseSitemapIndex](#parsesitemapindex)
- [lineSeparatedURLsToSitemapOptions](#lineseparatedurlstositemapoptions)
- [streamToPromise](#streamtopromise)
- [ObjectStreamToJSON](#objectstreamtojson)
- [SitemapItemStream](#sitemapitemstream)
- [Sitemap Item Options](#sitemap-item-options)
- [SitemapImage](#sitemapimage)
- [VideoItem](#videoitem)
- [LinkItem](#linkitem)
- [NewsItem](#newsitem)
- [Control each step with streams](#control-each-step-with-streams)
- [Add URLs to a set of sitemaps](#add-urls-to-a-set-of-sitemaps)
- [CLI input formats](#cli-input-formats)

## renderSitemap

Returns a promise for a sitemap as a string.

```js
import { renderSitemap } from 'sitemap';

const xml = await renderSitemap({
  hostname: 'https://example.com',
  entries: ['/', { url: '/blog', changefreq: 'daily' }],
});
```

Takes the [shared options](#shared-options). Rejects with a `RangeError` if the entries don't fit in one sitemap, which holds at most 50,000 entries and 50 MB of XML.

## writeSitemap

Writes a sitemap to a folder. If the entries don't fit in one file, writes several files and an index.

```js
import { open } from 'node:fs/promises';
import { writeSitemap } from 'sitemap';

const file = await open('./urls.txt');
try {
  const { url, files, count } = await writeSitemap({
    hostname: 'https://example.com',
    entries: file.readLines(),
    dir: './public',
  });
  console.log(`${count} URLs in ${files.length} files. Submit ${url}`);
} finally {
  await file.close(); // writeSitemap doesn't close it if it rejects
}
```

Takes the [shared options](#shared-options), and:

- **dir** (required): Folder to write to, absolute or relative. `writeSitemap` creates it if it doesn't exist. Don't pass a path from untrusted input.
- **limit**: Most entries per file, from 1 to 50,000. Default: 45000. A file also ends before it passes 50 MB. For a news sitemap, set `limit: 1000`, because Google allows at most [1,000 `news:news` tags](https://developers.google.com/search/docs/crawling-indexing/sitemaps/news-sitemap#news-sitemap-best-practices) in one sitemap.
- **publicBasePath**: Public folder of the files, relative to `hostname`, or to `sitemapHostname` if you set it. Default: `'./'`
- **sitemapHostname**: Where the sitemap files are hosted, if different from `hostname`. Used for the URLs in the index and for `url` in the result, together with `publicBasePath`. Page URLs still use `hostname`. Must be a valid `http://` or `https://` URL. Default: `hostname`. To submit a sitemap hosted on another site, see Google's rules for [cross-site submission](https://developers.google.com/search/docs/crawling-indexing/sitemaps/large-sitemaps).
- **gzip**: Write `.xml.gz` files. Default: `false`
- **signal**: An `AbortSignal` that stops the run.

The promise resolves to:

- **url**: The address to submit. It ends in `sitemap.xml`, or in `sitemap.xml.gz` with `gzip`.
- **files**: Absolute paths of the files written, starting with the one at `url`.
- **count**: Number of entries written.

If the entries fail or `signal` aborts the run, the existing files in `dir` stay as they were. If a run writes fewer files than the last one, the extra `sitemap-N.xml` files stay in `dir`, but the index no longer lists them.

## serveSitemap

Returns a request handler for Express, Connect, or `http.createServer()`.

```js
app.use(
  serveSitemap({
    hostname: 'https://example.com',
    entries: () => db.products.find(),
  })
);
```

Takes the [shared options](#shared-options), `limit` and `publicBasePath` from [writeSitemap](#writesitemap), and:

- **maxAge**: Seconds until a copy is refreshed. Also sent to clients in `Cache-Control`. Default: 3600
- **timeout**: Most seconds that generating a copy can take. A run that takes longer fails. Default: 600

`entries` must be an array or a function, because the handler reads the entries again on every refresh. If your query object is also a promise for all rows, return it from a function that isn't `async`, as above, so that rows are read one at a time.

The handler answers `GET` and `HEAD` requests for `/sitemap.xml` and the sitemaps it lists. After a refresh, it still serves the sitemaps that only the previous index listed, until the next refresh. It passes other requests to the next handler, or answers 404 if there is none. If you mount it on a path, such as `app.use('/maps', handler)`, set `publicBasePath` to the same path. The handler answers only under `publicBasePath`.

The first request waits until the whole sitemap is generated. If that fails, the handler passes the error to the next handler, or logs it and answers 500. If a later refresh fails, the handler logs the error and keeps serving the last good copy.

Each process keeps its copy in a folder in the system's temporary directory, and deletes it on a normal exit. A process that a signal ends leaves the folder behind.

## Shared options

`renderSitemap`, `writeSitemap` and `serveSitemap` take these options:

- **hostname** (required): Where the pages live. Entries that are paths are resolved against it.
- **entries** (required): The pages, as URLs, paths or [item options](#sitemap-item-options). Pass an array, anything you can loop over with `for await`, or a function that returns either. An entry that isn't a URL and has no `url` rejects with a `TypeError`, whatever the `level`.
- **level**: How to handle invalid entries, and an index over 50 MB. Default: `ErrorLevel.WARN`
- **logger**: Receives warnings, including one for each sitemap that has more than 1,000 entries with `news`. Pass `false` to silence them. Default: the console
- **errorHandler**: Replaces the default handling of invalid entries.
- **lastmodDateOnly**: Write `lastmod` without the time. Default: `false`
- **xmlns**: XML namespaces to declare, as in [SitemapStream](#sitemapstream).
- **xslUrl**: URL of an XSL stylesheet for the sitemaps. An index doesn't use it.

## SitemapStream

A [Transform](https://nodejs.org/api/stream.html#stream_implementing_a_transform_stream) for turning a [Readable stream](https://nodejs.org/api/stream.html#stream_readable_streams) of either [SitemapItemOptions](#sitemap-item-options) or url strings into a Sitemap. The readable stream it transforms **must** be in object mode.

```javascript
import { SitemapStream } from 'sitemap'

const sms = new SitemapStream({
  hostname: 'https://example.com', // optional only necessary if your paths are relative
  lastmodDateOnly: false, // defaults to false, flip to true for baidu
  // XML namespaces to declare on <urlset> - all by default. If an item uses one
  // that is off, its <url> declares it instead.
  xmlns: {
    news: true,
    xhtml: true,
    image: true,
    video: true,
    // Written as given, so escape & as &amp; and declare each prefix once
    // custom: ['xmlns:custom="https://example.com"']
  },
  logger: (level, ...message) => myLogger[level](...message), // defaults to the console, pass false to silence
  errorHandler: undefined // defaults to warning through `logger`, or throwing if level is ErrorLevel.THROW
})
const readable = // a readable stream of objects
readable.pipe(sms).pipe(process.stdout)
```

### Logging

Every stream (`SitemapStream`, `SitemapIndexStream`, `SitemapAndIndexStream`, `XMLToSitemapItemStream` and `XMLToSitemapIndexStream`) and `simpleSitemapAndIndex` accept a `logger` option of type `Logger`. The library sends the warnings it would otherwise print to that function instead of the console. `simpleSitemapAndIndex` passes it to the streams it creates; with `SitemapAndIndexStream` the option covers the index and oversized-entry warnings only, so pass `logger` to each `SitemapStream` you create in `getSitemapStream`. An explicit `errorHandler` on `SitemapStream` replaces the logger for validation warnings, and `validateSMIOptions()` called directly warns through the console unless given a handler. The function receives a level (`'warn'`, `'error'`, `'info'` or `'log'`) followed by the message parts. Pass `logger: false`, or set `level: ErrorLevel.SILENT`, to log nothing.

## XMLToSitemapItemStream

Takes a stream of xml and transforms it into a stream of SitemapOptions.
Use this to parse existing sitemaps into config options compatible with this library

```javascript
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { XMLToSitemapItemStream, ObjectStreamToJSON, ErrorLevel } from 'sitemap';

await pipeline(
  createReadStream('./some/sitemap.xml'),
  // turn the xml into sitemap option item options
  new XMLToSitemapItemStream({
    // optional
    level: ErrorLevel.WARN, // default is WARN pass SILENT to silence
    logger: false, // default is console log, pass false as another way to silence or your own custom logger
    maxEntries: 50000 // default; the most <url> entries to emit, Infinity turns the cap off
  }),
  // convert the object stream to JSON
  new ObjectStreamToJSON(),
  // write the library compatible options to disk
  createWriteStream('./sitemapOptions.json')
);
// sitemapOptions.json is complete now
```

The parser enforces the sitemaps.org limits while it reads, so untrusted input can't exhaust memory:

- After `maxEntries` `<url>` entries (default 50,000) it stops emitting items. The first time it drops an entry it records one error and emits `'maxEntriesExceeded'` with the cap. If nothing listens for that event, it logs the overflow through `logger` instead. `entryCount` counts every `<url>` seen, including dropped ones.
- It keeps at most 100 errors (`LIMITS.MAX_PARSER_ERRORS`) in its `errors` array; `errorCount` holds the full count, and `error` is the first error, or `null`.

A `SitemapItem` can't hold everything that a valid sitemap can contain. The parser logs a warning, which it doesn't add to `errors`, when it drops one of these:

- All but the last non-empty `video:price` or `video:id` of a video, or a `video:id` type other than `url`
- The `type` of an `xhtml:link`, or the `media` of an `amphtml` link
- All but the last alternate link without `hreflang` or `media`
- All but the first `news:news` of a page
- A `news:news` or `xhtml:link` outside `<url>`

## SitemapAndIndexStream

Use this to take a stream which may go over the sitemaps.org limits of 50,000 URLs or 50 MB (52,428,800 uncompressed UTF-8 bytes) and split it into an index and sitemaps.
SitemapAndIndexStream consumes a stream of urls and streams out index entries while writing individual urls to the streams you give it.
Provide it with a `getSitemapStream` function which, given an index, returns (or returns a `Promise` for) a 3-element tuple: the URL where the sitemap will ultimately be hosted, a stream to write the current sitemap to, and a target `Writable` stream (such as a file `WriteStream` or an upload stream). The target must not finish until its data is stored, because `SitemapAndIndexStream` waits for each target's `'finish'` event before finishing. If a returned promise rejects, the stream fails with an error naming the sitemap index and the rejection as its `cause`; if `SitemapAndIndexStream` is destroyed while the promise is pending, any streams it later resolves to are destroyed. This function will be called every time the next item in the stream would exceed either the provided `limit` or 52,428,800 uncompressed UTF-8 bytes (including the XML header, `<urlset>`, inline namespace declarations, and closing `</urlset>` tag), whichever comes first.
An entry that exceeds 52,428,800 bytes on its own is written to its own sitemap with a warning, or fails the stream when `level` is `ErrorLevel.THROW`.
If `getSitemapStream` returns a stream that isn't a `SitemapStream`, or a subclass that overrides `itemXML`, `write`, `_write`, `_writev`, `_transform`, or `_construct`, the size of its entries is unknown, so that sitemap splits only at `limit`. The size also leaves out anything that you write to the sitemap yourself, or add in `headXML`, `_flush`, or `push`. If you change the `hostname` or `lastmodDateOnly` of a sitemap while entries wait in it, those entries still count with their old size.
If `getSitemapStream` returns the sitemap's URL as a path, set `hostname`, as for [SitemapIndexStream](#sitemapindexstream). It applies only to the sitemap URLs in the index. For page URLs, set the `hostname` of each `SitemapStream`.

When uploading to remote storage, `getSitemapStream` can be `async` and return a custom `Writable` whose `final()` callback waits for the upload to complete before finishing.

Finish any asynchronous setup, such as getting the upload URL, before creating the streams. `SitemapAndIndexStream` can only attach error listeners once the promise resolves. If a stream emits `'error'` without a listener while you wait, Node.js can terminate the process.

```js
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { SitemapAndIndexStream, SitemapStream } from 'sitemap';

const sms = new SitemapAndIndexStream({
  getSitemapStream: async (i) => {
    const filename = `sitemap-${i}.xml.gz`;
    const uploadUrl = await getSignedUploadUrl(filename);
    const sitemapStream = new SitemapStream();
    const chunks = [];
    const target = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk);
        callback();
      },
      final(callback) {
        fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'content-type': 'application/gzip' },
          body: Buffer.concat(chunks),
        })
          .then((res) => {
            if (!res.ok) {
              throw new Error(`Upload failed: ${res.status}`);
            }
          })
          .then(() => callback(), callback);
      },
    });

    pipeline(sitemapStream, createGzip(), target).catch((err) => sms.destroy(err));
    return [`https://example.com/${filename}`, sitemapStream, target];
  },
});
```

To write compressed sitemaps to disk:

```js
import { createReadStream, createWriteStream } from 'node:fs';
import { resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import {
  SitemapAndIndexStream,
  SitemapStream,
  lineSeparatedURLsToSitemapOptions
} from 'sitemap';

const sms = new SitemapAndIndexStream({
  limit: 10000, // defaults to 45000
  // SitemapAndIndexStream will call this user provided function every time
  // it needs to create a new sitemap file. You merely need to return a stream
  // for it to write the sitemap urls to and the expected url where that sitemap will be hosted
  getSitemapStream: (i) => {
    const sitemapStream = new SitemapStream();
    const path = `./sitemap-${i}.xml.gz`;

    const ws = createWriteStream(resolve(path)); // write it to sitemap-NUMBER.xml.gz
    // compress the output of the sitemap, and report a failure of any stream to sms
    pipeline(sitemapStream, createGzip(), ws).catch((err) => sms.destroy(err));

    return [new URL(path, 'https://example.com/subdir/').toString(), sitemapStream, ws];
  },
});

await pipeline(
  lineSeparatedURLsToSitemapOptions(createReadStream('./your-data.json.txt')),
  sms,
  createGzip(),
  createWriteStream(resolve('./sitemap-index.xml.gz'))
);
// every sitemap and the index are complete now
```

The files are safe to read or upload only after the pipeline resolves. `end()` returns before they are written. Always return the write stream of the file as the third value, not a gzip stream, because `SitemapAndIndexStream` waits for it before it starts the next sitemap or finishes the index. See the [examples with and without gzip](#control-each-step-with-streams).

## simpleSitemapAndIndex

A simpler interface for creating sitemaps and indexes. Automatically handles splitting large datasets into multiple sitemap files.

```js
import { simpleSitemapAndIndex } from 'sitemap';

// writes sitemaps and index out to the destination you provide.
await simpleSitemapAndIndex({
  hostname: 'https://example.com',
  destinationDir: './',
  sourceData: [
    { url: '/page-1/', changefreq: 'daily', priority: 0.3 },
    { url: '/page-2/', changefreq: 'weekly', priority: 0.7 },
    // ... more URLs
  ],
  // optional: limit URLs per sitemap (default: 45000, must be 1-50000)
  limit: 45000,
  // optional: gzip the output files (default: true)
  gzip: true,
  // optional: public base path for sitemap URLs (default: './')
  publicBasePath: '/sitemaps/',
  // optional: XSL stylesheet URL for XML display
  xslUrl: 'https://example.com/sitemap.xsl',
  // or read from a file
  // sourceData: lineSeparatedURLsToSitemapOptions(createReadStream('./urls.txt')),
  // or
  // sourceData: './urls.txt',
});
```

### Options

- **hostname** (required): The base URL for all sitemap entries. Must be a valid `http://` or `https://` URL.
- **sitemapHostname** (optional): The base URL for sitemap index entries if different from `hostname`. Must be a valid `http://` or `https://` URL.
- **destinationDir** (required): Directory where sitemaps and index will be written. Pass an absolute path, or a path relative to the current working directory, such as `../public`. It's created if it doesn't exist. This path must be trusted. If any part of it comes from untrusted input, [check it first](#security).
- **sourceData** (required): URL source data. Can be:
  - Array of strings (URLs)
  - Array of `SitemapItemLoose` objects
  - String (path to a [line-separated file](#lineseparatedurlstositemapoptions) of URLs, JSON objects, or both; not a JSON array)
  - Readable stream
- **limit** (optional): Maximum URLs per sitemap file. Must be between 1 and 50,000 per [sitemaps.org spec](https://www.sitemaps.org/protocol.html). A new file is also started before the uncompressed XML exceeds 50 MB (52,428,800 UTF-8 bytes), whichever comes first. Default: 45000
- **gzip** (optional): Whether to gzip compress the output files. Default: true
- **publicBasePath** (optional): Base path for sitemap URLs in the index. Must not contain path traversal sequences. Default: './'
- **xslUrl** (optional): URL to an XSL stylesheet for XML display. Must be a valid `http://` or `https://` URL.

### Security

`simpleSitemapAndIndex` includes comprehensive security validation to protect against common attacks:

**URL Validation:**
- All URLs (hostname, sitemapHostname) must use `http://` or `https://` protocols only
- Maximum URL length enforced at 2048 characters per sitemaps.org specification
- URLs are parsed and validated to ensure they are well-formed

**Destination Directory:**

`destinationDir` must be trusted. `simpleSitemapAndIndex` writes to any folder that it names, including through an absolute path or `..`. It rejects only a value that is empty, isn't a string, or contains a null byte. If any part of the path comes from untrusted input, check that the result is inside a base folder that you choose:

```js
import { resolve, sep } from 'node:path';

const base = resolve('./sitemaps');
const destinationDir = resolve(base, untrustedFolder);
if (!destinationDir.startsWith(base + sep)) {
  throw new Error('The folder must be inside ./sitemaps');
}
```

This check doesn't follow symbolic links, so don't let untrusted users create links in the base folder.

**Path Traversal Protection:**
- `publicBasePath` is checked for path traversal sequences (`..`)
- Validation detects `..` in all positions (beginning, middle, end, standalone)
- Both Unix-style (`/`) and Windows-style (`\`) path separators are normalized and checked
- Null bytes (`\0`) are rejected to prevent path manipulation attacks

**XSL Stylesheet Security:**
- XSL URLs must use `http://` or `https://` protocols
- Case-insensitive checks block dangerous content patterns:
  - Script tags: `<script`, `<ScRiPt`, `<SCRIPT>`, etc.
  - Dangerous protocols: `javascript:`, `data:`, `vbscript:`, `file:`, `about:`
  - URL-encoded attacks: `%3cscript`, `javascript%3a`, etc.
- Maximum URL length enforced at 2048 characters

**Resource Limits:**
- Limit validated to be an integer between 1 and 50,000 per sitemaps.org specification
- Sitemap files are also split automatically before exceeding 50 MB (52,428,800 uncompressed UTF-8 bytes) per sitemaps.org specification
- Prevents resource exhaustion attacks and ensures search engine compatibility

**Data Validation:**
- Video ratings are validated to be valid numbers between 0 and 5
- Video view counts are validated to be non-negative integers
- Date values (lastmod, lastmodISO) are validated to be parseable dates

### Errors

May throw:

- `InvalidHostnameError`: Invalid or malformed hostname/sitemapHostname
- `InvalidPathError`: destinationDir is empty, isn't a string, or contains a null byte
- `InvalidPublicBasePathError`: publicBasePath contains path traversal or invalid characters
- `InvalidLimitError`: limit is out of range (not 1-50,000)
- `InvalidXSLUrlError`: xslUrl is invalid or potentially malicious
- `Error`: Invalid sourceData type or file system errors

## SitemapIndexStream

Writes a sitemap index when given a stream urls.

If your sitemap URLs are paths, set `hostname`. With `hostname: 'https://example.com/sub/'`, `/a.xml` becomes `https://example.com/a.xml`, and `b.xml` becomes `https://example.com/sub/b.xml`. A full URL keeps its own host. Without `hostname`, a path is skipped with a warning, or fails the stream when `level` is `ErrorLevel.THROW`. `SitemapAndIndexStream` fails at every level, because the sitemap would be missing from the index.

An index can list 50,000 sitemaps and hold 50 MB (52,428,800 bytes). Over a limit, the stream logs one warning and keeps writing, or fails when `level` is `ErrorLevel.THROW`. `SitemapAndIndexStream` does the same for its index.

```js
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SitemapIndexStream } from 'sitemap';

const sitemaps = [
  { url: 'https://example.com/' },
  { url: 'https://example.com/2' },
];

/**
 * writes the following
 * <?xml version="1.0" encoding="UTF-8"?>
   <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
   <sitemap>
      <loc>https://example.com/</loc>
   </sitemap>
   <sitemap>
      <loc>https://example.com/2</loc>
   </sitemap>
 */
await pipeline(
  Readable.from(sitemaps),
  new SitemapIndexStream({ level: 'warn' }),
  createWriteStream('./sitemap-index.xml')
);
// sitemap-index.xml is complete now
```

## xmlLint

Resolve or reject depending on whether the passed in xml is a valid sitemap or sitemap index.
This is just a wrapper around the xmlLint command line tool and thus requires
xmlLint to be installed on the system. It doesn't need network access, because the
package includes the sitemaps.org, Google, and W3C schemas. For their sources and
licenses, see [`schema/README.md`](../schema/README.md).

It rejects with `[error, stderr]` when the xml is invalid, and with `[error]`
alone when validation could not run, such as when xmlLint is not
installed.

**Security Note:** This function accepts XML content as a string or Readable stream
and always pipes it via stdin to xmllint. It does NOT accept file paths to prevent
command injection vulnerabilities.

```js
import { createReadStream, readFileSync } from 'fs';
import { xmlLint } from 'sitemap';

// Validate using a stream
xmlLint(createReadStream('./example.xml')).then(
  () => console.log('xml is valid'),
  ([err, stderr]) =>
    stderr === undefined
      ? console.error(err.message)
      : console.error('xml is invalid', stderr)
)

// Validate using a string
const xmlContent = readFileSync('./example.xml', 'utf8');
xmlLint(xmlContent).then(
  () => console.log('xml is valid'),
  ([err, stderr]) => console.error(stderr ?? err.message)
)
```

## parseSitemap

Read xml and resolve with an array of sitemap items or reject with an error

```js
import { createReadStream } from 'fs';
import { parseSitemap } from 'sitemap';

parseSitemap(createReadStream('./example.xml')).then(
  (items) => {
    // items is an array of sitemap items
    console.log(items);
  },
  (err) => console.log(err)
)
```

The parser stops emitting items after 50,000 `<url>` entries, so `parseSitemap` never resolves with more than that. It stops reading the source at that point, destroys it, and resolves with the first 50,000 items. It rejects if the source stream fails or the XML is truncated.

The parsers match elements by XML namespace, whatever prefix the document uses. They ignore an element in a namespace that they don't recognize, and report it as an unhandled tag.

## XMLToSitemapIndexStream

Takes a stream of sitemap index xml and transforms it into a stream of `IndexItem` objects (`{ url, lastmod? }`). Accepts the same `level`, `logger` and `maxEntries` options, and exposes the same `errors`, `errorCount`, `error` and `entryCount` fields, as [XMLToSitemapItemStream](#xmltositemapitemstream).

```js
import { createReadStream } from 'fs';
import { XMLToSitemapIndexStream, IndexObjectStreamToJSON } from 'sitemap';

createReadStream('./sitemap-index.xml')
  .pipe(new XMLToSitemapIndexStream())
  .pipe(new IndexObjectStreamToJSON())
  .pipe(process.stdout)
```

The stream emits at most `maxEntries` items (default 50,000, the sitemaps.org limit; `Infinity` turns the cap off) and drops the rest. The first time it drops an entry it records an error and emits `'maxEntriesExceeded'` with the cap. If nothing listens for that event, it logs the overflow through `logger` instead.

```js
const parser = new XMLToSitemapIndexStream({ maxEntries: 1000 });
parser.on('maxEntriesExceeded', (cap) => {
  console.error(`index has more than ${cap} entries`);
});
```

## parseSitemapIndex

Read sitemap index xml and resolve with an array of `IndexItem` objects, or reject with an error.

```js
import { createReadStream } from 'fs';
import { parseSitemapIndex } from 'sitemap';

const items = await parseSitemapIndex(
  createReadStream('./sitemap-index.xml'),
  1000 // optional maxEntries, default: 50000
);
```

If the index has more than `maxEntries` entries, `parseSitemapIndex` rejects and destroys both the source stream and the parser so no more input is read.

## lineSeparatedURLsToSitemapOptions

Takes a readable stream of text (for example, `fs.createReadStream(path)`) and emits one URL string or [`SitemapItemLoose` object](#sitemap-item-options) per line. LF and CRLF are both supported. This is also how `simpleSitemapAndIndex` reads a file passed as `sourceData`.

The reader trims surrounding whitespace (including a byte-order mark) and skips blank lines. The optional second argument controls how each remaining line is read:

- Omit `isJSON` to parse lines starting with `{` as JSON. Lines starting with `[` or `"` raise an error, and so do other lines with a tab inside them, such as tab-separated columns. The remaining lines pass through as URL strings.
- `{ isJSON: true }` parses every line as JSON. Use one sitemap item object per line.
- `{ isJSON: false }` treats every line as a URL string.

See [CLI input formats](#cli-input-formats) for an example and how to convert an array. The default output of `sitemap --parse` is directly reusable in the default mode.

## streamToPromise

Takes a stream returns a promise that resolves when stream emits finish.

```javascript
import { streamToPromise, SitemapStream } from 'sitemap';

const sitemap = new SitemapStream({ hostname: 'http://example.com' });
sitemap.write({ url: '/page-1/', changefreq: 'daily', priority: 0.3 })
sitemap.end()
streamToPromise(sitemap).then(buffer => console.log(buffer.toString())) // emits the full sitemap
```

Call `write()` for each item only if you have a small number of items. For more, [use `pipeline()`](#control-each-step-with-streams).

## ObjectStreamToJSON

A Transform that converts a stream of objects into a JSON Array or a line separated stringified JSON.

- @param [lineSeparated=false] whether to separate entries by a new line or comma

```javascript
import { Readable } from 'stream';
import { ObjectStreamToJSON } from 'sitemap';

Readable.from([{a: 'b'}])
  .pipe(new ObjectStreamToJSON())
  .pipe(process.stdout)
// prints [{"a":"b"}]
```

## SitemapItemStream

Takes a stream of SitemapItemOptions and spits out xml for each

```js
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SitemapItemStream } from 'sitemap';

const items = [
  { url: 'https://example.com', img: [], video: [], links: [] },
  { url: 'https://example.com/2', img: [], video: [], links: [] },
];

// writes <url><loc>https://example.com</loc></url><url><loc>https://example.com/2</loc></url>
await pipeline(
  Readable.from(items),
  new SitemapItemStream({ level: 'warn' }),
  createWriteStream('./items.xml')
);
// items.xml is complete now
```

## Sitemap Item Options

|Option|Type|eg|Description|
|------|----|--|-----------|
|url|string|`http://example.com/some/path`|The only required property for every sitemap entry. Must use `http` or `https`, and be 12 to 2,048 characters long after escaping|
|lastmod|string|'2019-07-29' or '2019-07-22T05:58:37.037Z'|When the page was last modified, in the W3C Datetime subset of ISO 8601. If you include a time, include a time zone. Use the date of the last significant change to the page, not the time you generated the sitemap: Google uses this value only if it's consistently accurate. <https://www.sitemaps.org/protocol.html#xmlTagDefinitions>|
|changefreq|string|'weekly'|How frequently the page is likely to change. For the acceptable values, see <https://www.sitemaps.org/protocol.html#xmlTagDefinitions>. Google and Bing ignore this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|priority|number|0.6|The priority of this URL relative to other URLs on your site. Valid values range from 0.0 to 1.0. The default priority of a page is 0.5. It is written with one decimal place, so `0.25` becomes `0.3`, unless `fullPrecisionPriority` is `true`. <https://www.sitemaps.org/protocol.html#xmlTagDefinitions>. Google and Bing ignore this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|fullPrecisionPriority|boolean|true|Write `priority` with all of its decimal places, so `0.25` stays `0.25`. The parser doesn't set this field, so set it on each item if you parse a sitemap and write it again. Otherwise the priorities are rounded.|
|img|object[]|see [#SitemapImage](#sitemapimage)|<https://support.google.com/webmasters/answer/178636?hl=en&ref_topic=4581190>|
|video|object[]|see [#VideoItem](#videoitem)|<https://support.google.com/webmasters/answer/80471?hl=en&ref_topic=4581190>|
|links|object[]|see [#LinkItem](#linkitem)|Tell search engines about localized versions <https://support.google.com/webmasters/answer/189077> and separate mobile pages|
|news|object|see [#NewsItem](#newsitem)|<https://support.google.com/webmasters/answer/74288?hl=en&ref_topic=4581190>|
|expires|string|'2019-01-01'|When the page expires. Any string that `new Date()` accepts. It is written, and returned by the parser, in the form `2019-01-01T00:00:00.000Z`. A W3C date that UTC would move outside the years 0000 to 9999 keeps its original form|
|ampLink|string|`http://ampproject.org/article.amp.html`||
|cdata|boolean|true|wrap url in cdata xml escape|

A URL can have at most 1,000 images, 100 videos and 100 links, and the text of one element at most 65,536 characters. Over a limit, `SitemapStream` warns or throws, depending on its `level`, and the parser drops the text or the extra entries.

`SitemapStream` also warns or throws for a page `url`, a video or news date, a video `duration` or `view_count`, a `lang` or `hreflang`, or a `platform` without a relationship that breaks the rules in the tables below. When it warns, it still writes the value.

### Fields that search engines ignore

Some fields are valid in a sitemap, but one or more search engines ignore them:

|Fields|Ignored by|
|------|----------|
|`changefreq`, `priority`|[Google](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) and [Bing](https://blogs.bing.com/webmaster/july-2025/Keeping-Content-Discoverable-with-Sitemaps-in-AI-Powered-Search)|
|Image `caption`, `title`, `geoLocation`, and `license`|[Google, since August 2022](https://developers.google.com/search/blog/2022/05/spring-cleaning-sitemap-extensions)|
|Video `category`, `gallery_loc`, `price`, `player_loc:autoplay`, and `player_loc:allow_embed`, including the `gallery_loc:title` and `price:*` attributes|[Google, since August 2022](https://developers.google.com/search/blog/2022/05/spring-cleaning-sitemap-extensions)|

You can leave these fields in an existing sitemap: they don't cause errors, and other consumers might
read them. This library still writes and parses them. Google's XSD files also still define the image
and video fields, so passing schema validation doesn't mean that Google uses a field.

## SitemapImage

Sitemap image
<https://support.google.com/webmasters/answer/178636?hl=en&ref_topic=4581190>

|Option|Type|eg|Description|
|------|----|--|-----------|
|url|string|`http://example.com/image.jpg`|The URL of the image.|
|caption|string - optional|'Here we did the stuff'|The caption of the image. Maximum 512 characters. Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|title|string - optional|'Star Wars EP IV'|The title of the image. Maximum 512 characters. Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|geoLocation|string - optional|'Limerick, Ireland'|The geographic location of the image. Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|license|string - optional|`http://example.com/license.txt`|A URL to the license of the image. Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|

## VideoItem

Sitemap video. <https://support.google.com/webmasters/answer/80471?hl=en&ref_topic=4581190>

|Option|Type|eg|Description|
|------|----|--|-----------|
|thumbnail_loc|string|`"https://rtv3-img-roosterteeth.akamaized.net/store/0e841100-289b-4184-ae30-b6a16736960a.jpg/sm/thumb3.jpg"`|A URL pointing to the video thumbnail image file|
|title|string|'2018:E6 - GoldenEye: Source'|The title of the video. Maximum 100 characters.|
|description|string|'We play gun game in GoldenEye: Source with a good friend of ours. His name is Gruchy. Dan Gruchy.'|A description of the video. Maximum 2048 characters. |
|content_loc|string - optional|`"http://streamserver.example.com/video123.mp4"`|A URL pointing to the actual video media file. Should be one of the supported formats. HTML is not a supported format. Flash is allowed, but no longer supported on most mobile platforms, and so may be indexed less well. Must not be the same as the `<loc>` URL. Google requires this field or `player_loc`. Without both, `SitemapStream` logs a warning.|
|player_loc|string - optional|`"https://roosterteeth.com/embed/rouletsplay-2018-goldeneye-source"`|A URL pointing to a player for a specific video. Usually this is the information in the src element of an `<embed>` tag. Must not be the same as the `<loc>` URL. Google requires this field or `content_loc`. Without both, `SitemapStream` logs a warning.|
|'player_loc:autoplay'|string - optional|'ap=1'|a string the search engine can append as a query param to enable automatic playback. Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|'player_loc:allow_embed'|string 'YES'\|'NO' or boolean - optional|'yes'|Whether the search engine can embed the video in search results. Allowed values are yes or no. `true` is written as yes, and `false` as no. Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|duration|number - optional| 600| Duration of the video in whole seconds, from 0 to 28800|
|expiration_date| string - optional|"2012-07-16T19:20:30+08:00"|The date after which the video will no longer be available, in W3C format.|
|view_count|number - optional|'21000000000'|The number of times the video has been viewed. A whole number.|
|publication_date| string - optional|"2018-04-27T17:00:00.000Z"|The date the video was first published, in W3C format.|
|category|string - optional|"Baking"|A short description of the broad category that the video belongs to. This is a string no longer than 256 characters. Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|restriction|string - optional|"IE GB US CA"|Whether to show or hide your video in search results from specific countries.|
|restriction:relationship| string - optional|"deny"||
|gallery_loc| string - optional|`"https://roosterteeth.com/series/awhu"`|Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|gallery_loc:title|string - optional|"awhu series page"|Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|price|string - optional|"1.99"|The price to download or view the video. Omit this tag for free videos. Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|price:resolution|string - optional|"HD"|Specifies the resolution of the purchased version. Supported values are hd and sd. Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|price:currency| string - optional|"USD"|currency [Required] Specifies the currency in ISO 4217 format. Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|price:type|string - optional|"rent"|type [Optional] Specifies the purchase option. Supported values are `rent` and `purchase`. Google ignores this field. See [Fields that search engines ignore](#fields-that-search-engines-ignore).|
|uploader|string - optional|"GrillyMcGrillerson"|The video uploader's name. Only one <video:uploader> is allowed per video. String value, max 255 characters.|
|uploader:info|string - optional|"https://example.com/about"|Specifies the URL of a webpage with additional information about this uploader. This URL must be in the same domain as the `<loc>` tag.
|platform|string - optional|"tv"|Whether to show or hide your video in search results on specified platform types. This is a list of space-delimited platform types. See <https://support.google.com/webmasters/answer/80471?hl=en&ref_topic=4581190> for more detail. Needs `platform:relationship`.|
|platform:relationship|string 'allow'\|'deny' - required with `platform`|'allow'|Whether the video is shown or hidden on the platforms in `platform`.|
|id|string - optional|||
|tag|string[] - optional|['Baking']|An arbitrary string tag describing the video. Tags are generally very short descriptions of key concepts associated with a video or piece of content.|
|rating|number - optional|2.5|The rating of the video. Supported values are float numbers|
|family_friendly|string 'YES'\|'NO' - optional|'YES'||
|requires_subscription|string 'YES'\|'NO' - optional|'YES'|Indicates whether a subscription (either paid or free) is required to view the video. Allowed values are yes or no.|
|live|string 'YES'\|'NO' - optional|'NO'|Indicates whether the video is a live stream. Supported values are yes or no.|

## LinkItem

<https://support.google.com/webmasters/answer/189077>

|Option|Type|eg|Description|
|------|----|--|-----------|
|lang|string - optional|'en'|The language of the page at `url`, such as `en`, `en-GB` or `x-default`. `hreflang` also works.|
|media|string - optional|'only screen and (max-width: 640px)'|A media query for the devices that the page at `url` is for, such as a separate mobile page. <https://developers.google.com/search/docs/crawling-indexing/mobile/mobile-sites-mobile-first-indexing>|
|url|string|`'http://example.com/en/'`||

A link needs a language, a `media` value, or both. `SitemapStream` drops a link that has neither and reports `InvalidLinkHreflang`: it warns or throws, depending on its `level`. It reports a malformed language, such as `en_US`, in the same way, but keeps the link when it warns.

## NewsItem

<https://support.google.com/webmasters/answer/74288?hl=en&ref_topic=4581190>

|Option|Type|eg|Description|
|------|----|--|-----------|
|access|string - 'Registration' \| 'Subscription'| 'Registration' - optional||
|publication| object|see following options||
|publication['name']| string|'The Example Times'|The `<name>` is the name of the news publication. It must exactly match the name as it appears on your articles on news.google.com, except for anything in parentheses. Maximum 256 characters.|
|publication['language']|string|'en'|The `<language>` is the language of your publication. Use an ISO 639 language code (2 or 3 letters).|
|genres|string - optional|'PressRelease, Blog'||
|publication_date|string|'2008-12-23'|Article publication date in W3C format, using either the "complete date" (YYYY-MM-DD) format or the "complete date plus hours, minutes, and seconds"|
|title|string|'Companies A, B in Merger Talks'|The title of the news article. Maximum 200 characters.|
|keywords|string - optional|"business, merger, acquisition, A, B"||
|stock_tickers|string - optional|"NASDAQ:A, NASDAQ:B"||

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

To read the items from a text file, see [SitemapAndIndexStream](#sitemapandindexstream).

## Add URLs to a set of sitemaps

If you already have several sitemaps and an index, [examples/add-urls.js](../examples/add-urls.js) adds URLs without writing the whole set again. It fills the last sitemap, up to 45,000 URLs or 50 MB, then starts new ones. On the first run, it creates the set. To put fewer URLs in each sitemap, pass the number as the third argument.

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

## CLI input formats

Pass a filename or pipe in one entry per line (LF or CRLF). An entry can be an
absolute URL or a [sitemap item](#sitemap-item-options) as a JSON object.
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
