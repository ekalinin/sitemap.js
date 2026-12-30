# Changelog

## Unreleased

### [BREAKING CHANGES]

#### Node.js 24 or later is required

- The minimum was 22.22.1. [Support for Node.js 22 ends on
  2027-04-30](https://github.com/nodejs/Release#release-schedule).
- `@types/node` 22 no longer satisfies the dependency range. Use 24 or 26.

#### The parsers match elements by namespace

- `parseSitemap`, `parseSitemapIndex` and the parser streams ignore an element
  in a namespace that they don't recognize, and report it as an unhandled tag,
  such as `{unrecognized}x:loc`.
  They used to match it by its name or prefix.
- **A sitemap with `xmlns="https://www.sitemaps.org/schemas/sitemap/0.9"` parses
  to an empty list.** The namespace starts with `http://`, not `https://`. At the
  default level, you get warnings and no error. Any other wrong namespace URI has
  the same effect. A sitemap that declares no namespace parses as before.
- `sitemap --prepend` exits with code 1 if it can't read any URL from the
  existing file, such as one with a wrong namespace URI or a sitemap index.

#### A file with the name of a command needs a path

`sitemap read` runs the new command `read`. To read a file with the name
`write`, `read`, `check`, `diff`, `split`, `build` or `serve`, write
`sitemap ./read`.

#### `SitemapStream` reports more than 50,000 URLs

- With the default error handler, at `ErrorLevel.THROW` the 50,001st URL fails
  the stream with a `RangeError` instead of being written (#589). At
  `ErrorLevel.WARN` (the default), it logs one warning per stream and keeps
  writing every URL. A custom `errorHandler` replaces that handling. At
  `ErrorLevel.SILENT`, it reports nothing and doesn't call `errorHandler`. The
  sitemaps.org protocol allows at most 50,000 URLs in one sitemap
  (`LIMITS.MAX_SITEMAP_ITEM_LIMIT`).

#### Upgraded `sax` to 2.0

- `parseSitemap`, `parseSitemapIndex` and the parser streams now reject some
  malformed XML that they used to accept: whitespace before the XML
  declaration, more than one root element, a repeated attribute on one tag, and
  an empty or whitespace-only document.
- Line endings in parsed text are normalized to `\n`, as the XML specification
  requires.
- The messages of some XML syntax errors changed.
- The parser streams no longer have a `saxStream` property. sax 2 removed the
  Node.js stream it exposed.
- Documents passed as bytes are decoded with the encoding that their XML
  declaration names, such as ISO-8859-1. They used to be rejected. If the
  declaration is wrong, such as `ISO-8859-1` on a file that is UTF-8, the text is
  garbled and there is no error: `café` becomes `cafÃ©`.
- `@types/sax` is no longer a dependency, because sax 2 includes its own types.

#### `SitemapAndIndexStream` rejects limits that are not integers

- The constructor throws `InvalidLimitError` for a `limit` such as `1.5` or
  `NaN`. It used to accept them, then write too many items to each sitemap or
  never start a second one. Out-of-range limits now throw `InvalidLimitError`
  too, with a different message than before, and so do numeric strings such as
  `'100'`.

#### `SitemapStream` rejects options that make the XML invalid

- The constructor throws if a value in `xmlns.custom` has an unescaped `&` or a
  character that XML doesn't allow, if an attribute is repeated, or if a prefix
  isn't declared. Declaring a built-in prefix, such as `xmlns:video`, now needs
  `video: false`. Each of these used to produce a file that XML parsers reject.
- `SitemapStream` and `SitemapIndexStream` throw `InvalidXSLUrlError` if
  `xslUrl` has a character that XML doesn't allow, for the same reason.

#### `SitemapStream` reports more values that the sitemap schemas reject

- `SitemapStream` and `validateSMIOptions()` throw at `ErrorLevel.THROW`, and
  warn at `ErrorLevel.WARN`, for:
  - a video `duration` or `view_count` that isn't a whole number in plain
    digits, such as `1.5` or `1e21`
  - a video or news `publication_date`, or a video `expiration_date`, that isn't
    a real W3C date, such as `yesterday` or `2026-02-30` (`InvalidDate`)
  - a video `platform` without `platform:relationship`
    (`InvalidVideoPlatformRelationship`)
  - a malformed `lang` or `hreflang`, such as `en_US`
  - a page `url` that isn't `http` or `https`, or isn't 12 to 2,048 characters
    long after escaping (`InvalidURLError`)

  They used to be written without a message. The output at `WARN` is the same as
  before. Shorter W3C dates, such as `2026-12`, still give no message, although
  the schemas reject them.

#### An index over 50,000 sitemaps or 50 MB is reported

- `SitemapIndexStream` and `SitemapAndIndexStream` fail with a `RangeError` at
  `ErrorLevel.THROW` if the index gets more than 50,000 sitemaps or 52,428,800
  bytes, the limits of the sitemap protocol (#585). At `ErrorLevel.WARN`, the
  default, they log one warning for each limit and write the same index as before.
  They used to say nothing at any level.
- `writeSitemap` and `serveSitemap` do the same for the size of their index,
  according to their `level` and `logger`. `simpleSitemapAndIndex` and
  `sitemap --index` log the warnings.

#### The validator, the normalizer, the writer and the parsers follow the same field rules

- `SitemapStream` and `validateSMIOptions` throw the new `InvalidFieldSize`
  error at `ErrorLevel.THROW`, and warn at `ErrorLevel.WARN`, for a field or list
  over one of these limits. They used to accept it, and the parsers then dropped
  or cut it.
  - News title: 200 characters. News publication name: 256.
  - Image caption and image title: 512 characters each.
  - Text of any other video, image or news element: 65,536 characters.
  - For each URL: 1,000 images, 100 videos and 100 alternate links.
- `SitemapStream` and `validateSMIOptions` warn with the new
  `MissingVideoLocation` error for a video that has neither `content_loc` nor
  `player_loc`, because Google requires one of the two. The output doesn't
  change. It's a warning at `ErrorLevel.THROW` too, and an `errorHandler` gets
  it with `ErrorLevel.WARN`. A custom handler that throws whatever the level is
  now throws for these videos.
- `SitemapStream` writes `<video:duration>0</video:duration>` for a video with
  `duration: 0`. It used to leave the element out.
- `parseSitemap` and `XMLToSitemapItemStream` set `expires` on items that have
  `<expires>`, in the form `2019-01-01T00:00:00.000Z`. They used to leave it out
  and report it as unhandled, which failed the stream at `ErrorLevel.THROW` on the
  library's own output. Code that compares whole items now sees this property.
- They report an `<expires>` that isn't a real date in ISO 8601 format as
  invalid, and leave it out. They used to report it as unhandled.
- `normalizeURL` returns the key `player_loc:allow_embed` for every video, with
  the value `undefined` if it isn't set. It used to leave the key out.

#### Every URL is escaped and completed

- `SitemapStream` and `normalizeURL` escape `ampLink`, `androidLink`, an image
  `license`, and a video's `thumbnail_loc`, `content_loc`, `player_loc`,
  `gallery_loc` and `uploader:info` the way they escape a page `url`, and
  complete a relative path in them when `hostname` is set. They used to write
  them unchanged. With `hostname`, any text that isn't an absolute URL counts as
  a path, such as `cdn.example.com/a.jpg`. A value that can't be read as a URL is
  still written unchanged, as is a relative path without `hostname` (#580).
- `SitemapIndexStream` and `SitemapAndIndexStream` write each sitemap URL in the
  same form. `https://www.example.com/ümlat a.xml` in an index is now
  `https://www.example.com/%C3%BCmlat%20a.xml`, and `https://example.com` is
  `https://example.com/`. The limit of 2,048 characters applies to the
  escaped URL too. An index URL that grows past it is invalid:
  `SitemapIndexStream` skips it with a warning, or fails at `ErrorLevel.THROW`.

#### `SitemapAndIndexStream` fails if it can't list a sitemap

- If `getSitemapStream` returns an invalid sitemap URL, the stream fails at
  every `ErrorLevel`. At `ErrorLevel.WARN` (the default) and
  `ErrorLevel.SILENT`, it used to write the sitemap and leave it out of the
  index. A path without a `hostname` is one such URL.

#### Alternate links can have `media` instead of a language

- In the `LinkItem` type, `lang` is optional (#127). TypeScript code that reads
  `lang` from a link, such as one that `parseSitemap` returned, now has to handle
  `undefined`.
- `parseSitemap` and `XMLToSitemapItemStream` return a `rel="alternate"` link that
  has `media` but no `hreflang` in `links`. They used to return it as
  `androidLink`, without `media`.
- `SitemapStream` writes the `media` of a link. It used to ignore it, so it now
  fails if a link has a language and a `media` that isn't a string. It also
  fails if a link has `media` and a `lang` that isn't a string, where it used to
  drop the link with a warning.

#### `simpleSitemapAndIndex` writes to any `destinationDir`

- `destinationDir` can be an absolute path, contain `..`, or name a folder such
  as `v1..2` (#478). Each of these used to throw `InvalidPathError`.
- **If your app passes untrusted input to `destinationDir`, validate it first.**
  The library no longer rejects absolute or `..` paths, so such input can now
  write sitemap files to any folder that the process can write to. `docs/api-v10.md`
  shows how to check a path against a base folder.
- An empty value, a value that isn't a string, and a null byte still throw
  `InvalidPathError`. `validatePath()` and `publicBasePath` work as before.

#### Types of input fields are wider

These types accept more than before. That can stop TypeScript code that reads
them, or calls the function itself, from compiling. The code still runs.

- `SitemapItemLoose['changefreq']` is `EnumChangefreq` or a string such as
  `'daily'`.
- `VideoItemLoose['player_loc:allow_embed']` is `EnumYesNo` or a boolean.
- `getSitemapStream` in the options of `SitemapAndIndexStream` returns a tuple or
  a `Promise` for one, and the last item is a `Writable` and not a `WriteStream`.

#### A video without a title or description no longer stops the stream

- If `title` or `description` is `undefined`, `SitemapStream` writes an empty tag
  and logs an `InvalidVideoFormat` warning, as it does for an empty string. It
  used to fail with a `TypeError`. To stop on such a video, use
  `ErrorLevel.THROW`.

### Deprecations

- Everything that you import from `sitemap` still works, and v12 removes it. Each
  name has an `@deprecated` tag that names the replacement, so an editor strikes
  it through. Lint rules such as `@typescript-eslint/no-deprecated` report it. The
  [migration guide](docs/migrating.md) lists every name, option and field.
- The CLI flags of v10, such as `--parse`, still work. They print a note to
  standard error that names the new command. If a script sends standard error to
  the same file, as `> sitemap.xml.gz 2>&1` does, the note ends up in the sitemap
  and breaks it. `sitemap --help` lists the commands in place of the flags.

### Features

- The new entry point `sitemap/xml` writes sitemaps without Node.js modules, so
  it also runs in runtimes such as Cloudflare Workers. `renderSitemap` returns a
  string. `formatSitemap` and `formatIndex` return chunks of XML that you can
  loop over or pass to `pipeline()`. `import ... from 'sitemap'` works as
  before. The two differ on bad data: in `sitemap/xml`, a page with an unusable
  URL stops the run unless you pass `skipInvalid`, and other unusable values are
  left out and reported to `onIssue`.
- `sitemap/xml` also reads. `readSitemap` and `readIndex` read text, bytes, a
  file stream or a `fetch` body, and detect gzip. `readSet` reads every sitemap
  that an index lists, and `readLines` reads a list of URLs or JSON lines. What
  you read, you can write back. They differ from the v10 parsers: a web page or
  a feed is an error, and so are more entries than `maxEntries`.
- The new entry point `sitemap/files` has a `writeSitemap` that can upload
  (#612). Pass `write` in place of `dir`, and it gets each file as bytes, one at
  a time, with the index last. If an upload fails, the index isn't sent. It also
  splits at `maxBytes`, puts the newest `lastmod` of each sitemap in the index,
  leaves a file alone that would stay the same, and returns what crawlers need
  as `robotsTxt` and `needs`. In `files`, the index is last. The `writeSitemap`
  that you import from `sitemap` works as before.
- `writeSite` in `sitemap/files` writes a site that `defineSitemap` describes to
  a folder or to storage. To divide the work between jobs, pass `part`, such as
  `'2/8'`, and then give the files of every job to `writeSiteIndex`, which lists
  only those. If no page is usable, it fails and leaves the last index.
- `serveSitemap` in `sitemap/files` takes the same list as the one in `sitemap`,
  and answers repeat requests with a 304 (#614). `max-age` is the time that the
  copy has left, so a CDN doesn't keep it for longer. `onRefreshError` gets the
  error when a refresh fails, and replaces `logger`. The function that you import
  from `sitemap` works as before.
- The new entry point `sitemap/site` answers requests without keeping anything
  between them, on Node.js, Express, Workers, Bun and Deno (#611).
  `defineSitemap` takes your lists and callbacks, and answers `/sitemap.xml`
  and the sitemaps it lists. A request reads only the entries of its own
  sitemap, so replicas with different data still serve sets that fit together.
  `byId` groups pages by ranges of 5,000 numeric IDs. `nodeHandler` turns a site
  into a handler for Express or `http.createServer()`. Responses have an `ETag`,
  and with `version`, a repeat request gets a 304 without reading entries.
- The CLI has the commands `write`, `read`, `check`, `diff` and `split`. For
  their options, run `sitemap write --help`. They take several files, standard
  input as `-`, gzip, and a tab between a URL and its date. `write -o` replaces
  the file only if every line has a usable URL, so
  `sitemap write sitemap.xml - -o sitemap.xml` adds pages in place. A bad
  value or a repeated URL is left out with a note. `check`
  lists each problem with its line, also as marks in a GitHub pull request, and
  doesn't need `xmllint`. The exit status is 1 for a problem in the data and 2 if
  the command can't run. Every other command line works as before, apart from
  the breaking change above.
- The commands `build` and `serve` take the site from `sitemap.config.ts`, whose
  default export is what `defineSitemap` returns. `sitemap build -o public`
  writes the files that `sitemap serve` answers with on `localhost`. To divide
  a build between jobs, save what `build --part 2/8` prints, and give the lists
  of all jobs to `build --finish`. In a package with `"type": "commonjs"`, which
  `npm init` sets, name the file `sitemap.config.mts` and pass `--config`.
- `sitemap/xml`, `sitemap/files` and `sitemap/site` throw a `TypeError` for an
  option of v10, such as `sitemapHostname`, and name the replacement. In plain
  JavaScript, it would otherwise be ignored.
- Bundlers leave out the parts of the package that you don't import.
- `writeSitemap` accepts `sitemapHostname` for sitemaps hosted on a different
  host than the pages, such as a CDN (#615). It applies to the URLs in the
  index and to `url` in the result, together with `publicBasePath`. Page URLs
  still use `hostname`. It defaults to `hostname`. An invalid value rejects
  with `InvalidURLError` before any file is written.
- `SitemapAndIndexStream`'s `getSitemapStream` callback now accepts any
  `Writable` stream as its third tuple element (not only `node:fs`
  `WriteStream`) and may return a `Promise` for the tuple (#613). Rejected
  promises fail the stream with the sitemap index and original `cause`, and
  streams resolved after the index stream is destroyed are destroyed.
- An item in `links` can have `media`, such as
  `'only screen and (max-width: 640px)'`, to point to a separate mobile page
  (#127). It can replace `lang`, or go with it. The parsers return it.
- `renderSitemap`, `writeSitemap` and `serveSitemap` generate a sitemap as a
  string, as files, or as a route on an Express or Node.js server. They take any
  iterable of entries, split at 45,000 entries or 50 MB, and write an index when
  one is needed. If the entries fail partway, existing files stay unchanged. The
  stream classes and `simpleSitemapAndIndex` work as before.
- `SitemapItemLoose` accepts `changefreq` as a string, such as `'daily'`, as
  well as an `EnumChangefreq` member (#379). Code that reads the field may need a
  change, as [Types of input fields are wider](#types-of-input-fields-are-wider)
  explains. TypeScript still rejects a value that the sitemap schema doesn't
  define. `SitemapItem`, which `parseSitemap` returns, still uses the enum.
- `renderSitemap`, `writeSitemap` and `serveSitemap` log a warning for each
  sitemap that has more than 1,000 entries with `news`, the most that Google
  allows (#587). To split a news sitemap at that size, pass `limit: 1000`.

- `SitemapIndexStream` and `SitemapAndIndexStream` accept a `hostname` option
  (#396). They complete a sitemap URL that is a path, such as `/sitemap-0.xml`,
  with it. They used to skip such a URL with a warning, or fail at
  `ErrorLevel.THROW`. In `SitemapAndIndexStream`, the option applies only to the
  sitemap URLs in the index. Page URLs still use the `hostname` of each
  `SitemapStream`. An invalid `hostname` throws `InvalidURLError`. JavaScript
  callers could already pass one, and it was ignored.
- The new `add-urls` example adds URLs to an existing set of sitemaps and their
  index (#313). It rewrites only the last sitemap, and leaves the existing files
  unchanged if reading or writing fails. The README lists its limits.
- `parseSitemap`, `XMLToSitemapItemStream` and `sitemap --prepend` log a warning
  when they drop some valid content that a `SitemapItem` can't hold (#586): a
  repeated `video:price` or `video:id`, a `video:id` type other than `url`, the
  `type` of an `xhtml:link`, the `media` of an `amphtml` link, and all but the
  last alternate link without `hreflang` or `media`. The warnings aren't parse
  errors, so nothing new fails at `ErrorLevel.THROW`.

### Performance

These numbers compare with 10.0.0, on an Apple M5 Pro with Node.js 24.

- Reading is 5 to 6 times as fast: 565 ms instead of 3,686 ms for a sitemap of
  100,000 URLs. It uses more memory: 165 MB instead of 103 MB in that test. The
  use levels off. For 60 sitemaps of 50,000 URLs, it peaked at 268 MB, and
  10.0.0 at 219 MB.
- Writing entries with images, videos or links takes 17% less time. Writing plain
  URLs takes 2 to 3% longer.
- Splitting 100,000 URLs with `SitemapAndIndexStream` takes 6% longer, 207 ms
  instead of 195 ms, because it now measures each entry to stay below 50 MB.
- Importing the package takes about 2 ms longer.
- `simpleSitemapAndIndex` and the CLI write gzipped sitemaps faster: 176 ms
  instead of 868 ms for 100,000 URLs on an Apple M5 Pro. They now join the XML
  into chunks of about 64 KB before compressing it. The XML is the same.
- `sitemap --parse --gzip` does the same with its JSON: 84 ms instead of 605 ms
  for 45,000 URLs.

### Bug fixes

- `parseSitemap` and `XMLToSitemapItemStream` keep the first `news:news` of a page
  and ignore any other, with a warning. They used to join the text of both. They
  also ignore a `news:news` or `xhtml:link` outside `<url>`, which used to move
  into the next page (#586).
- `parseSitemap` and `XMLToSitemapItemStream` don't mix several `video:price`
  elements of a video. They keep the last one that has a price, or the last one
  if all are empty. They used to fill in what it left out, such as `type`, from
  an earlier one, which gave a price that isn't in the sitemap.
- `SitemapAndIndexStream`, `simpleSitemapAndIndex` and `sitemap --index` now
  start a new sitemap before the current one exceeds 50 MB (52,428,800
  uncompressed UTF-8 bytes), in addition to the URL `limit` (#327). Sitemaps
  with many localized links, images or videos used to exceed the sitemaps.org
  50 MB limit when fewer than `limit` URLs were written. An entry that cannot
  fit in any sitemap on its own is written to its own sitemap with a warning,
  or fails the stream at `ErrorLevel.THROW`.
- The CLI, `simpleSitemapAndIndex` and `lineSeparatedURLsToSitemapOptions` fail
  if a URL line has a tab inside it. They used to drop the tab, so a line with a
  URL and a date in two columns became one wrong URL, such as
  `https://example.com/a2026-01-02`. `lineSeparatedURLsToSitemapOptions` still
  passes such lines through with `isJSON: false`.
- `sitemap` exits with code 2 if you pass more than one input file. It used to
  read the first one, ignore the others and exit 0, even if they didn't exist.
- `sitemap --parse` ends its last line with a newline, so `wc -l` and
  `while read` no longer miss the last page. `ObjectStreamToJSON` still doesn't
  end its last line.
- `sitemap --parse`, `ObjectStreamToJSON` and `IndexObjectStreamToJSON` escape
  U+2028 and U+2029, so the CLI can read its own output back (#573). For an empty
  sitemap, `--single-line-json` and both streams with `lineSeparated: false` now
  give `[]` instead of `]` (#574).
- The CLI, `simpleSitemapAndIndex` and `lineSeparatedURLsToSitemapOptions` skip
  blank lines, trim whitespace and accept a byte-order mark. A line that starts
  with `[` or `"` is an error unless you set `isJSON`. `simpleSitemapAndIndex`
  used to turn such lines into page URLs (#575).
- `parseSitemap`, `parseSitemapIndex` and the parser streams read every W3C
  Datetime form (#554). They used to drop a year, a year and month, a time
  without seconds, and fractional seconds that aren't three digits, and report
  each as an invalid date.
- When converting a date to UTC would put the year outside 0000–9999, sitemap
  and index writers keep the original valid timestamp and its offset (#576).
  They previously wrote a signed six-digit year that the parsers rejected. If
  the original isn't a W3C date, it's handled like any other invalid date.
  `parseSitemap` keeps such a timestamp in `<expires>` too.
- `sitemap --help` describes `--single-line-json` correctly: it prints one JSON
  array instead of one object per line. The README and `api.md` list the input
  formats that the CLI and `lineSeparatedURLsToSitemapOptions` accept (#311).
- `SitemapStream` and `SitemapIndexStream` write a CR in text, and a tab, LF or
  CR in an attribute value, as a character reference. XML readers, including
  `parseSitemap`, used to read a raw CR back as LF and a raw tab or line break
  in an attribute as a space, so a caption or `gallery_loc:title` with line
  breaks came back changed.
- `sitemap --prepend` exits with code 1 when the existing sitemap and the new
  URLs together exceed 50,000 URLs, and its limit error points to `--index`.
  It used to write a sitemap with more than 50,000 URLs and exit 0.
- `sitemap` without `--index` exits with code 1 when its input has more than
  50,000 URLs, and the error points to `--index` (#584). It used to write them
  all to one sitemap and exit 0. The output can already be partly written when
  the error appears.
- The `update-sitemap` example appends new URLs after the existing entries,
  respects backpressure, and leaves the original file untouched when parsing,
  size limits, or writing fail. The README now describes how to append to an
  existing sitemap with the CLI and in code.
- The `express.example.js` example runs (#559). It used to fail at startup,
  because it imported files that `stream-json` 3 doesn't have. It also used
  `__dirname`, which ES modules don't define.
- The README, `api.md` and the examples show how to wait until every sitemap file
  is written: they await `pipeline()` from `node:stream/promises` (#362). Code
  that followed the old examples could upload files that were missing or
  incomplete. The new examples also respect backpressure, and stop with an error
  if gzip or a file write fails.
- `parseSitemap`, `parseSitemapIndex` and the parser streams match elements by
  namespace instead of by prefix (#533). A sitemap that used another prefix,
  such as `<ns0:loc>`, parsed to an empty list. If `<image>` declared the image
  namespace as its default, its `<loc>` replaced the page URL.
- `player_loc:allow_embed` accepts `true` and `false`, which `SitemapStream`
  writes as `yes` and `no`. A boolean used to fail the stream.
- If an item uses a namespace that the `xmlns` option turned off, such as
  `links` with `xhtml: false`, `SitemapStream` declares it on that item's
  `<url>`. The prefix used to be undeclared, which made the file invalid.
- The parser streams accept namespace declarations on any element. They used to
  report one outside `<urlset>` as an unhandled attribute, which failed the
  stream at `ErrorLevel.THROW`.
- `SitemapAndIndexStream` fails with `ERR_STREAM_PREMATURE_CLOSE` when a
  sitemap's write stream is destroyed after `end()` but before its data is
  written. It used to report success and leave an empty or truncated file.
- `lineSeparatedURLsToSitemapOptions`, `ReadlineStream` and `mergeStreams` fail
  with the error of an input that fails, such as a missing file. The error used
  to crash the process, even if the caller handled errors on the returned
  stream. `simpleSitemapAndIndex` crashed the process for the same reason, and
  now rejects. `sitemap missing.txt` prints the error on one line instead of a
  stack trace. They also fail with `ERR_STREAM_PREMATURE_CLOSE` if an input is
  destroyed before it ends. The returned stream used to never end.
- With `mergeStreams`, handle errors on the stream that it returns. A listener
  on the input is no longer enough: an input error that nothing handles on the
  merged stream crashes the process.
- The same three close their inputs when they are destroyed. An input that has
  not ended then emits an `'error'` event with the code
  `ERR_STREAM_PREMATURE_CLOSE`, as it does with `pipeline()` from `node:stream`.
  If a server stops reading an upload early, it can still reply through
  `node:http` or the HTTP/2 compatibility API. It can't reply through the HTTP/2
  `'stream'` event or a raw `net.Socket`, because closing the input closes the
  connection's write side too.
- `mergeStreams` delivers every item to a slow reader. It used to end while
  items were still buffered, which dropped them. It also ends when it is given
  no streams.
- `xmlLint` rejects with the error of a stream that fails, such as a missing
  file. It used to crash the process. If `sitemap --validate` can't read the
  file, it prints the error on one line, and the exit code changes from 1 to 2.
- `sitemap --validate` and `xmlLint` work with libxml2 2.15 and later, whose
  `xmllint` can't download schemas. They used to reject every sitemap with video,
  image, news or `xhtml:link` tags there. The package now includes the Google and
  W3C schemas, so validation needs no network access on any version. The schemas
  have their own copyright notices, which are in `schema/README.md`.
- If a schema in the package can't be loaded, `sitemap --validate` prints which
  one and exits with code 2. It used to call the sitemap invalid and exit with
  code 1. `xmlLint` rejects with `[error]` alone in that case, instead of
  `[error, stderr]`.
- `sitemap --validate` and `xmlLint` accept a valid sitemap index (#581). They
  used to reject every index with `No matching global declaration available`.
- `sitemap --validate` and `xmlLint` work if the path of the installed package
  contains `#`, `?` or a percent escape such as `%41`. They used to reject every
  sitemap.
- `streamToPromise` rejects with `ERR_STREAM_PREMATURE_CLOSE` if the stream is
  destroyed before it ends. It used to never settle.
- Stream constructors no longer change the options object that they are given,
  so a frozen object works. Node.js stream options that the object inherits,
  such as `highWaterMark` from a prototype, are ignored.
- `SitemapStream`, `validateSMIOptions` and the parsers count characters, not
  UTF-16 units, for the limits on titles, descriptions, categories, captions and
  publication names, so a video title of 100 emoji is allowed (#582).
  `stock_tickers` accepts letters and digits of any script, as `\w` does in the
  news schema. As in the schema, `_` isn't one of them, so a ticker with `_` is
  now reported. An empty `price`, `platform` or `restriction` with an attribute
  is written if all its attributes are valid, and the parsers read it back. A
  price without a `price:type` is still an error, so an empty one that has only
  a currency is now reported when you parse a sitemap and write it again.

## 10.0.0 - 2026-10-19

### [BREAKING CHANGES]

#### Dropped CommonJS build — the package is now ESM-only

- **`require('sitemap')` is no longer supported** on Node versions without
  built-in `require(esm)`. The `dist/cjs` build, the `require` export condition,
  and `tsconfig.cjs.json` are all gone; `exports` now resolves to `dist/index.js`
  for every consumer. Migrate to `import { SitemapStream } from 'sitemap'`.
- **Node.js >=22.22.1 now required** (previously >=20.19.5). CommonJS
  consumers can still load this package through `require(esm)`, which landed
  unflagged in 22.12; the floor is 22.22.1 to match the development toolchain.
- Build output flattened from `dist/esm/*` and `dist/cjs/*` to `dist/*`. The
  `bin` entry is now `dist/cli.js`.

#### `simpleSitemapAndIndex` defaults to 45,000 URLs per sitemap

- The default `limit` drops from 50,000 to 45,000, the same default
  `SitemapAndIndexStream` and the CLI already use (`DEFAULT_SITEMAP_ITEM_LIMIT`).
  The headroom keeps rich entries (images, video, news) under the 50MB
  uncompressed file-size limit. A 50,000-URL input now produces two sitemap
  files instead of one; pass `limit: 50000` to keep the old output.

#### `SitemapStream` writes an empty sitemap instead of erroring

- Ending a `SitemapStream` without writing any items now produces a
  well-formed empty `<urlset>` instead of failing with `EmptySitemap`
  (#394, #421). This matches `SitemapIndexStream`, which already wrote an empty
  `<sitemapindex>`. `EmptySitemap` is still exported but deprecated and no
  longer thrown. An empty `<urlset>` does not pass strict `sitemap.xsd`
  validation, which requires at least one `<url>`; search engines accept it.

#### One `logger` option across the library; `xmlNS` renamed to `xmlns`

- `SitemapStream`, `SitemapIndexStream`, `SitemapAndIndexStream` and
  `simpleSitemapAndIndex` accept the same `logger` option the parsers already
  had (#348). Validation warnings that went straight to `console.warn` now go
  through it. Pass `false` to silence. The `Logger` type is now exported.
- Invalid news and video attribute values now go through `errorHandler` (and
  so the logger) like every other validation error, instead of a hardcoded
  `console.warn`. The warning text is now the error's name and message, which starts with
  the item's URL. Under `ErrorLevel.THROW` a custom `errorHandler` receives
  these errors too, like every other validation error; the default handler
  still throws.
- The `SitemapStream` property `xmlNS` is now `xmlns`, matching the option
  name (#300). `xmlNS` still works as a deprecated alias. `SitemapStream.errorHandler` is always set now; it defaults to
  a handler that warns through `logger`.

#### Both XML parsers share one error store and entry cap

`XMLToSitemapItemStream` and `XMLToSitemapIndexStream` now extend one internal
base class, so they report errors and cap entries the same way.

- `XMLToSitemapIndexStream.error` is a read-only getter for the first error
  (`errors[0]`, or `null`). Assigning to it now throws a `TypeError` in strict
  mode. The index parser also gains the `errors` array (capped at
  `LIMITS.MAX_PARSER_ERRORS`) and `errorCount`, where it previously kept only
  the first error.
- `XMLToSitemapItemStream` reports a sitemap with more than 50,000 `<url>`
  entries once, instead of logging and recording an error for every dropped
  entry, so `errorCount` and the log no longer grow with the overflow. It
  gains the index parser's `maxEntries` option, `entryCount` property and
  `'maxEntriesExceeded'` event, and an `error` getter. `urlCount` still works
  as a deprecated alias for `entryCount`. `parseSitemap` still resolves with
  the first 50,000 items, but it now stops reading once the cap is crossed
  and destroys the source stream, as `parseSitemapIndex` already did.
- Both parsers now fail on a truncated document (an element left unclosed
  when the input ends), like any other malformed XML. Before, the
  unfinished entry was dropped silently. `parseSitemap` and
  `parseSitemapIndex` reject in that case, and `parseSitemap` now also
  rejects when the source stream fails instead of never settling.
- The index parser's warnings for an invalid `<loc>` or `<lastmod>` are now
  logged as one message, the same text recorded in `errors`. The recorded
  lastmod error now reads `Invalid lastmod date format in sitemap index: …`.

#### `SitemapAndIndexStream` destroys itself on error

- When a sitemap stream errors, or `getSitemapStream` throws or returns an
  invalid tuple, `SitemapAndIndexStream` now destroys itself and emits the
  error once. It used to emit the error without stopping, so the same failure
  could be emitted twice, and a `getSitemapStream` failure was followed by a
  generic `No sitemap stream available` error. Code that listened for `error`
  and kept writing now gets write-after-destroy errors instead.

#### `sitemap --index --gzip` names sitemaps `sitemap-N.xml.gz`

- With `--gzip`, `sitemap --index` now writes each sitemap to `sitemap-N.xml.gz`
  and lists that URL in the index, as `simpleSitemapAndIndex` already did. It
  used to write gzipped data to `sitemap-N.xml` and index it under that name,
  so crawlers fetched gzip bytes from a `.xml` URL. Update scripts that upload
  or serve `sitemap-*.xml` after a gzipped run.

#### `SitemapStream` reports item errors as stream errors

- `SitemapStream` and `SitemapItemStream` now report a failure on an item
  through the stream: `write()` no longer throws, and the stream emits
  `error` and is destroyed. This covers an invalid item at
  `ErrorLevel.THROW`, an item `normalizeURL` rejects (such as an invalid
  `lastmod`), and an item that can't be serialized (such as a non-string
  video attribute at `ErrorLevel.SILENT`). Before, the error was thrown out
  of `write()`, so a piped source crashed the process with an uncaught
  exception. Code that wrapped `write()` in `try`/`catch` must listen for
  `error` instead, or use `pipeline()`.
- `SitemapStream` checks `xmlns.custom` in its constructor, so an invalid
  custom namespace now throws from `new SitemapStream()` instead of from the
  first `write()`.
- `SitemapStream` serializes each item itself instead of piping it through an
  internal `SitemapItemStream`, so it now outputs one chunk per item. The XML
  is unchanged.

#### Stricter `priority` and alternate-link validation

- A `priority` of `NaN` is now reported as a `PriorityInvalidError`: it
  throws at `ErrorLevel.THROW` and warns at `WARN`. It used to skip
  validation and write `<priority>NaN</priority>` at every level.
- An alternate link with no `lang` or `hreflang` is now reported as the new
  `InvalidLinkHreflang` error at `WARN` and `THROW`, and dropped from the
  output at `WARN` and `SILENT`. `SitemapItemStream`, which doesn't
  validate, drops it too, with no warning. Every level used to fail with a
  `TypeError` from the XML writer. Writing the link without `hreflang` would
  produce the `androidLink` markup, which parses back as `androidLink`.

#### Error classes are exported by name; `UndefinedTargetFolder` removed

- `index.ts` lists the error classes explicitly instead of
  `export * from './lib/errors.js'`, like the public types, so a new error
  class is public only once it is added there.
- `UndefinedTargetFolder` is removed. Nothing has thrown it since 7.0.0,
  which removed `createSitemapsAndIndex`, its only user.

### Changed

- The CLI parses arguments with Node's built-in `util.parseArgs` instead of
  the `arg` package, which is no longer a dependency (#471). Unknown options
  and a non-integer `--limit` now print a message and exit with code 2 instead
  of throwing an uncaught error.
- Test suite migrated from Jest to the built-in Node.js test runner. Coverage
  thresholds moved from `jest.config.cjs` into the `test:coverage` script and are
  enforced in CI by a dedicated job.
- CI now runs on Linux, Windows and macOS across Node 22/24/26. Lint, formatting
  and typechecking run once rather than on every matrix leg.
- **Stricter `<loc>` validation in the sitemap parser**: `XMLToSitemapItemStream`
  now validates `<loc>` values with the same `validateURL` used by the sitemap
  index parser, adding a URL-parseability check on top of the existing length
  and protocol checks. A malformed URL that passed the old checks but fails
  `new URL()` is now dropped with a warning (or throws under
  `ErrorLevel.THROW`). Warn/error messages for invalid `<loc>` values changed to
  the `Invalid URL in sitemap: …` form.
- **`validateURL` throws `InvalidURLError`**, a new subclass of
  `InvalidHostnameError` (so `instanceof InvalidHostnameError` still matches).
  Its message reads `Invalid URL "…": …` instead of `Invalid hostname "…": …`,
  and it shows at most the first 100 characters of the offending value.
- **Stricter video validation in `validateSMIOptions`**: a video `duration`,
  `rating` or `view_count` that is `NaN`, `Infinity` or otherwise non-numeric
  is now reported as invalid (and throws under `ErrorLevel.THROW`). Previously
  only out-of-range finite numbers were caught, so `NaN` slipped through.
- `XMLToSitemapItemStream` now buffers each element's character data and
  handles it once at the next tag boundary: text and CDATA chunks within one
  element are joined, surrounding whitespace is trimmed for CDATA as it already
  was for text, whitespace between chunks is kept (`Episode <![CDATA[One]]>`
  now parses as `Episode One`, not `EpisodeOne`), and stray character data
  between elements is reported against
  the enclosing element instead of overwriting the previous one. Character data
  longer than `LIMITS.MAX_PARSER_CHAR_DATA_LENGTH` (64 KiB) for one element is
  dropped with a warning.
- Internal: the parser's duplicated `text`/`cdata` SAX handlers were collapsed
  into one, and its inline bounds checks (priority, video duration/rating/view
  count, ISO dates) now delegate to shared guards in `lib/validation.ts`, with
  the bounds defined once in `LIMITS`.
- `XMLToSitemapIndexStream` now handles character data the same way: text and
  CDATA within one `<loc>` or `<lastmod>` are joined and trimmed, stray
  character data is reported against the enclosing element, and values longer
  than `LIMITS.MAX_PARSER_CHAR_DATA_LENGTH` are dropped with a warning.
  Unhandled CDATA is now logged as `unhandled text for tag:` instead of
  `unhandled cdata for tag:`. Both parsers share one buffer,
  `createCharDataBuffer` in `lib/utils.ts`.
- **`XMLToSitemapIndexStream` enforces the 50,000-entry spec limit itself.**
  Entries past `LIMITS.MAX_SITEMAP_ITEM_LIMIT` are dropped with a single error
  (which throws under `ErrorLevel.THROW`), and a new `entryCount` property counts
  every `<sitemap>` seen. Previously only the `parseSitemapIndex` wrapper capped
  entries, so piping the stream directly had no limit. `parseSitemapIndex` still
  rejects an over-limit index and stops reading as soon as the limit is crossed,
  but a `maxEntries` above 50,000 no longer raises the limit. A new
  `maxEntries` stream option lowers the cap, or raises it (`Infinity` turns it
  off) for callers that knowingly parse oversized indexes. When the cap is
  crossed the stream emits `'maxEntriesExceeded'`, and logs the overflow only
  if nothing listens for that event, so `parseSitemapIndex` rejects without
  also logging. `maxEntries: 0` is allowed (nothing is emitted, and
  `parseSitemapIndex` rejects on the first entry); a negative, fractional or
  `NaN` value is rejected, and `parseSitemapIndex` destroys the source stream
  before rejecting.
- Errors that `simpleSitemapAndIndex` and `SitemapAndIndexStream` wrap, such
  as `Failed to write sitemap files: …` or a `getSitemapStream` failure, now
  carry the original error as `cause`.
- `SaxParserStreamOptions`, the shared base of `XMLToSitemapItemStreamOptions`
  and `XMLToSitemapIndexItemStreamOptions`, is exported.
- `LIMITS` gains the bounds the validators use: `MIN_PRIORITY`,
  `MAX_PRIORITY`, `PRIORITY_STRING_REGEX`, `MIN_VIDEO_DURATION`,
  `MAX_VIDEO_DURATION`, `MIN_VIDEO_RATING`, `MAX_VIDEO_RATING` and
  `MIN_VIDEO_VIEW_COUNT`.
- `LIMITS.MAX_URL_ENTRIES` is deprecated. Nothing reads it; the parsers cap
  entries at `LIMITS.MAX_SITEMAP_ITEM_LIMIT` (the same value), which their
  `maxEntries` option overrides.

### Fixed

- A string `priority` no longer crashes `SitemapStream` with
  `item.priority.toFixed is not a function` (#393). A plain decimal string
  such as `'0.5'` or `'.5'` is converted to a number (hex, binary and
  exponent forms such as `'0x1'` or `'1e-1'` are not), and
  `SitemapItemLoose.priority` now accepts `number | string`. Any other value,
  including an empty string, is reported as a `PriorityInvalidError` at
  `WARN` and `THROW`, and written as given at `WARN` and `SILENT`, like other
  invalid values. `isValidPriority` rejects non-numbers instead of coercing
  them.
- `isValidYesNo` accepts only a whole `yes`, `Yes`, `YES`, `no`, `No` or `NO`.
  Its unanchored alternation used to accept any value that started with `YES`,
  contained `NO` or `yes`, or ended in `no`, such as `NOPE` or `maybe-yes`, so
  the parsers and `validateSMIOptions` let those values through.
- `XMLToSitemapItemStream` reports an invalid `video:requires_subscription`,
  `video:family_friendly`, `video:live` or `player_loc` `allow_embed` value as a
  warning and a parse error. It used to drop the value without a word. It also
  trims whitespace around `allow_embed`, as it already does for element text.
- `validateSMIOptions` checks `requires_subscription`, `live` and
  `player_loc:allow_embed` as well as `family_friendly`, and reports an invalid
  value with the new `InvalidVideoYesNo` error.
- `SitemapAndIndexStream` errors with `ERR_STREAM_PREMATURE_CLOSE` instead of
  hanging when a sitemap's write stream is destroyed before it finishes, at any
  point in the sitemap. A `SitemapAndIndexStream` destroyed during rotation no
  longer opens another sitemap file once the current one has finished.
- `SitemapAndIndexStream` destroys itself with the error when a sitemap's write
  stream fails while the sitemap is still open, such as `EACCES` or `EISDIR`
  when opening the file. It used to crash the process with an unhandled
  `error` event. `simpleSitemapAndIndex` now rejects in that case.
- Destroying a `SitemapAndIndexStream` also destroys the open sitemap and its
  write stream, so the file descriptor is released.
- `SitemapAndIndexStream` destroys the streams `getSitemapStream` returned when
  it rejects the tuple, instead of leaving their file open.
- At `ErrorLevel.THROW`, `SitemapAndIndexStream` fails when the index rejects a
  sitemap's index item, such as a non-http(s) URL. It used to drop the error,
  writing the sitemap file without listing it in the index.
- `simpleSitemapAndIndex` and the CLI connect each sitemap to its gzip and file
  streams with `pipeline()`, so a gzip failure fails the sitemap instead of
  leaving the write stream open.
- `SitemapAndIndexStream` fails with the error, instead of leaving an unhandled
  promise rejection, when writing the first item of a sitemap after rotation
  throws.
- At `ErrorLevel.THROW`, `SitemapIndexStream` no longer outputs a partial
  `<sitemap><loc>` element before it fails on an invalid `lastmod`.
- `simpleSitemapAndIndex` and the CLI validate each sitemap URL before they
  create its file, so a URL the index rejects no longer leaves an empty
  sitemap file behind. They now fail on such a URL at every error level.
- `sitemap --index` prints a stream error and exits with code 1 instead of
  crashing with an unhandled `error` event.
- `sitemap --validate` exits with code 1 when the sitemap is invalid and 2 when
  validation cannot run (xmllint missing or not executable, or schema not
  found). It used to exit 0 in every case, so scripts and CI could not detect a
  failed validation. An xmllint that fails to start for a reason other than
  `ENOENT`, such as `EACCES`, now rejects `xmlLint()` with `[error]` alone
  instead of `[error, '']`, so it is no longer reported as an invalid sitemap.
- `sitemap --prepend` writes every entry of the prepended sitemap, then the new
  URLs. Both sources were piped into one stream, so whichever ended first
  ended the sitemap: a large prepended file was cut off after its first entries
  and failed with a write-after-end error.
  A prepended file with more than 50,000 URLs, the most a sitemap may hold,
  now fails with exit code 1 instead of being silently truncated.
- `sitemap --parse`, `--prepend` and the default mode print a stream error,
  such as a parse error or a missing input file, and exit with code 1 instead
  of crashing with an unhandled `error` event. In those modes a reader that
  closes stdout early, such as `| head`, is not treated as an error. In
  `--index` mode it still is (exit code 1), because the sitemap files written
  so far are left incomplete.
- `xmlLint()` and `sitemap --validate` find the bundled `schema/` directory
  when the package is installed as a dependency. The lookup searched relative
  to `process.cwd()`, so outside this repository it threw a synchronous
  "Schema directory not found" error that crashed the CLI. It now walks up from
  the module's own directory, and a missing schema rejects the promise instead
  of throwing.
- `xmlLint()` destroys a `Readable` input if xmllint exits or fails to start
  before reading all of it, so the source no longer stays paused with its file
  descriptor open.
- `SitemapStream` and `SitemapIndexStream` check their public `level` field
  when they warn, so changing `level` after construction takes effect again,
  as it did in 9.0.1.
- `@types/node` is a runtime dependency again, as it was in 9.0.1, because the
  published type definitions import Node's stream types. The range now covers
  every supported Node major (`^22 || ^24 || ^26`), so npm can share a
  consumer's own copy.
- `XMLToSitemapItemStream` now treats CDATA sections as ordinary character data
  in every tag. Previously only the 8 tags from issue #445 (`loc`, `image:loc`,
  `video:title`, `video:description`, `news:name`, `news:title`,
  `image:caption`, `image:title`) accepted CDATA; content in any other tag was
  logged as unhandled.
- `xmlLint()` no longer probes for the binary with `which`, which is not a
  command on Windows and made validation report `XMLLintUnavailable` there even
  when xmllint was installed. A missing binary is now detected via `ENOENT` from
  the spawn itself, which is correct on every platform.
- The published tarball now contains only `dist/` and `schema/` (via a `files`
  allowlist), so maintainer files such as `CLAUDE.md` no longer ship to
  consumers (#480).
- The CLI locates `package.json` by walking up from its own directory instead of
  a hardcoded relative depth, so `--version` no longer breaks when the build
  output layout changes.
- `sitemap --index` reports an invalid `--limit` with the same message as
  `simpleSitemapAndIndex`'s `InvalidLimitError`, prefixed with `--limit:`, and
  accepts only decimal digits: forms such as `1e3`, `0x10` or ` 250 ` are
  rejected rather than converted.
- `InvalidLimitError` says the limit must be an integer between 1 and 50000,
  rather than a number, since fractional limits are rejected too.
- `XMLToSitemapItemStream` no longer adds an empty `{ url: '', lang: '' }`
  entry to `links` for an `xhtml:link` that lacks `rel` or `href` or has an
  unsupported `rel`. It still warns and records a parse error.
- `XMLToSitemapItemStream` and `XMLToSitemapIndexStream` copy their options
  instead of setting `objectMode` on the object the caller passed in.

### Documentation

- `api.md` now documents `XMLToSitemapIndexStream` and `parseSitemapIndex`, and
  the 50,000-entry and error-array caps the parsers enforce.
- `api.md` no longer claims `simpleSitemapAndIndex` accepts an absolute
  `destinationDir`; absolute paths have been rejected since 9.0.1 (#478).
- JSDoc examples for `parseSitemap` and `parseSitemapIndex` use `import` and
  current APIs instead of `require()` and the removed `createSitemap`.

## 9.0.1 - 2026-02-27 — Security Patch

**Behavior change:** `simpleSitemapAndIndex` now throws `InvalidPathError` when
`destinationDir` is an absolute path (BB-04). Pass a path relative to the
working directory, or use `SitemapAndIndexStream` directly.

- **BB-01**: Fix XML injection via unescaped `xslUrl` in stylesheet processing instruction — special characters (`&`, `"`, `<`, `>`) in the XSL URL are now escaped before being interpolated into the `<?xml-stylesheet?>` processing instruction
- **BB-02**: Enforce 50,000 URL hard limit in `XMLToSitemapItemStream` — the parser now stops emitting items and emits an error when the limit is exceeded, rather than merely logging a warning
- **BB-03**: Cap parser error array at 100 entries to prevent memory DoS — `XMLToSitemapItemStream` now tracks a separate `errorCount` and stops appending to the `errors` array beyond `LIMITS.MAX_PARSER_ERRORS`
- **BB-04**: Reject absolute `destinationDir` paths in `simpleSitemapAndIndex` to prevent arbitrary file writes — passing an absolute path (e.g. `/tmp/sitemaps`) now throws immediately with a descriptive error
- **BB-05**: `parseSitemapIndex` now destroys source and parser streams immediately when the `maxEntries` limit is exceeded, preventing unbounded memory consumption from large sitemap index files

## 9.0.0 - 2025-11-01

This major release modernizes the package with ESM-first architecture, drops support for Node.js < 20, and includes comprehensive security and robustness improvements.

### [BREAKING CHANGES]

#### Dropped Node.js < 20 Support

- **Node.js >=20.19.5 now required** (previously >=14.0.0)
- **npm >=10.8.2 now required** (previously >=6.0.0)
- Dropped support for Node.js 14, 16, and 18

#### ESM Conversion with Dual Package Support

- Package now uses `"type": "module"` in package.json
- Built as dual ESM/CJS package with conditional exports
- **Import paths in ESM require `.js` extensions** (TypeScript will add these automatically)
- Both ESM and CommonJS imports continue to work:

  ```js
  // ESM (new default)
  import { SitemapStream } from 'sitemap'

  // CommonJS (still supported)
  const { SitemapStream } = require('sitemap')
  ```

- CLI remains ESM-only at `dist/esm/cli.js`

#### Build Output Changes

- ESM output: `dist/esm/` (was `dist/`)
- CJS output: `dist/cjs/` (new)
- TypeScript definitions: `dist/esm/index.d.ts` (was `dist/index.d.ts`)

#### Node.js Modernization

- All built-in Node.js modules now use `node:` protocol imports (`node:stream`, `node:fs`, etc.)
- Uses native promise-based `pipeline` from `node:stream/promises` (instead of `promisify(pipeline)`)
- TypeScript target updated to ES2023 (from ES2022)

### New Exports

The following validation functions and constants are now part of the public API:

**Validation Functions** (from `lib/validation.js`):

- `validateURL()`, `validatePath()`, `validateLimit()`, `validatePublicBasePath()`, `validateXSLUrl()`
- Type guards: `isPriceType()`, `isResolution()`, `isValidChangeFreq()`, `isValidYesNo()`, `isAllowDeny()`
- `validators` - object containing regex validators for all sitemap fields

**Constants** (from `lib/constants.js`):

- `LIMITS` - security limits object (max URL length, max items per sitemap, video/news/image constraints, etc.)
- `DEFAULT_SITEMAP_ITEM_LIMIT` - default items per sitemap file (45,000)

**New Type Export**:

- `SimpleSitemapAndIndexOptions` interface now exported

### Features

#### Comprehensive Security Validation

- **Parser Security** (#461): Added resource limits and comprehensive validation to sitemap index parser and stream
  - Max 50K URLs per sitemap, 1K images, 100 videos per entry
  - String length limits on all fields
  - URL validation (http/https only, max 2048 chars)
  - Protocol injection prevention (blocks javascript:, data:, file:, ftp:)
  - Path traversal prevention (blocks `..` sequences)

- **Stream Validation** (#456, #455, #454): Added comprehensive validation to all stream classes
  - Enhanced XML entity escaping (including `>` character)
  - Attribute name validation
  - Date format validation (ISO 8601)
  - Input validation for numbers (reject NaN/Infinity), dates (check Invalid Date)
  - XSL URL validation to prevent script injection
  - Custom namespace validation (max 20 namespaces, max 512 chars each)

- **XML Generation Security** (#457): Comprehensive validation and documentation in sitemap-xml
  - Safe XML attribute and element generation
  - Protection against XML injection attacks

#### Robustness Improvements

- **Sitemap Item Stream** (#453): Improved robustness and type safety
- **Sitemap Index Stream** (#449): Enhanced robustness and test coverage
- **Sitemap Index Parser** (#448): Improved error handling and robustness
- **Code Quality** (#458): Comprehensive security and code quality improvements across codebase

### Fixes

- Fixed TS151002 warning and test race condition (#455)
- Improved sitemap-item-stream robustness and type safety (#453)
- Enhanced sitemap-index-stream error handling (#449)
- Improved sitemap-index-parser error handling (#448)
- Fixed coverage reporting (#399, #434)
- Fixed invalid XML regex for better performance (#437, #417)
- Improved normalizeURL performance (#416)

### Refactoring

- **Architecture Reorganization** (#460): Consolidated constants and validation
  - Created `lib/constants.ts` - single source of truth for all shared constants
  - Created `lib/validation.ts` - centralized all validation logic and type guards
  - Eliminated duplicate constants and validation code across files
  - Prevents inconsistencies where different files used different values

### Infrastructure

#### Build System

- Dual ESM/CJS build with separate TypeScript configurations
  - `tsconfig.json` - ESM build (NodeNext module resolution)
  - `tsconfig.cjs.json` - CJS build (CommonJS module)
- Build outputs `package.json` with `"type": "commonjs"` to `dist/cjs/`
- Test infrastructure converted to ESM
- Updated Jest configuration for ESM support

#### Testing

- Converted to ts-jest for better TypeScript support (#434)
- All 172+ tests passing with 91%+ code coverage
- Enhanced security-focused test coverage
- Performance tests converted to `.mjs` format

#### Dependencies

- Updated `sax` from ^1.2.4 to ^1.4.1
- Updated `@types/node` from ^17.0.5 to ^24.7.2
- Removed unused dependencies (#459)
- Updated all dev dependencies to latest versions
- Replaced babel-based test setup with ts-jest

#### Developer Experience

- Updated examples to ESM syntax in README (#452)
- Updated API documentation for accuracy and ESM syntax (#452)
- Added comprehensive CLAUDE.md with architecture documentation
- Improved ESLint and Prettier integration
- Updated git hooks with Husky 9.x

### Upgrade Guide for 9.0.0

#### 1. Update Node.js Version

Ensure you are running Node.js >=20.19.5 and npm >=10.8.2:

```bash
node --version  # Should be 20.19.5 or higher
npm --version   # Should be 10.8.2 or higher
```

#### 2. Update Package

```bash
npm install sitemap@9.0.0
```

#### 3. Import Syntax (No Changes Required for Most Users)

Both ESM and CommonJS imports continue to work:

```js
// ESM - works the same as before
import { SitemapStream, streamToPromise } from 'sitemap'

// CommonJS - works the same as before
const { SitemapStream, streamToPromise } = require('sitemap')
```

**Note**: If you're importing from the package in an ESM context, the module resolution happens automatically. If you're directly importing library files (not recommended), you'll need `.js` extensions.

#### 4. Existing Code Compatibility

- ✅ **All existing valid data continues to work unchanged**
- ✅ **Public API is fully compatible** - same classes, methods, and options
- ✅ **Stream behavior unchanged** - all streaming patterns continue to work
- ✅ **Error handling unchanged** - `ErrorLevel.WARN` default behavior maintained
- ⚠️ **Invalid data may now be rejected** due to enhanced security validation
  - URLs must be http/https protocol (no javascript:, data:, etc.)
  - String lengths enforced per sitemaps.org spec
  - Resource limits enforced (50K URLs, 1K images, 100 videos per entry)

#### 5. TypeScript Users

- Update `tsconfig.json` if needed to support ES2023
- Type definitions are now at `dist/esm/index.d.ts` (automatically resolved by package.json exports)
- No changes needed to your TypeScript code

#### 6. New Optional Features

You can now import validation utilities and constants if needed:

```js
import { LIMITS, validateURL, validators } from 'sitemap'

// Check limits
console.log(LIMITS.MAX_URL_LENGTH) // 2048

// Validate URLs
const url = validateURL('https://example.com/page')

// Use validators
if (validators['video:rating'].test('4.5')) {
  // valid rating
}
```

## 8.0.2 - Bug Fix Release

### Bug Fixes

- **fix #464**: Support `xsi:schemaLocation` in custom namespaces - thanks @dzakki
  - Extended custom namespace validation to accept namespace-qualified attributes (like `xsi:schemaLocation`) in addition to `xmlns` declarations
  - The validation regex now matches both `xmlns:prefix="uri"` and `prefix:attribute="value"` patterns
  - Enables proper W3C schema validation while maintaining security validation for malicious content
  - Added comprehensive tests including security regression tests

### Example Usage

The following now works correctly (as documented in README):

```javascript
const sms = new SitemapStream({
  xmlns: {
    custom: [
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
      'xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9 http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd"'
    ]
  }
});
```

### Testing

- ✅ All existing tests passing
- ✅ 8 new tests added covering positive and security scenarios
- ✅ 100% backward compatible with 8.0.1

### Files Changed

2 files changed: 144 insertions, 5 deletions

## 8.0.1 - Security Patch Release

**SECURITY FIXES** - This release backports comprehensive security patches from 9.0.0 to 8.0.x

### Security Improvements

- **XML Injection Prevention**: Enhanced XML entity escaping, added `>` character escaping, attribute name validation
- **Parser Security**: Added resource limits (max 50K URLs, 1K images, 100 videos per sitemap), string length limits, URL validation (http/https only, max 2048 chars)
- **Protocol Injection Prevention**: Block dangerous protocols (javascript:, data:, file:, ftp:) in sitemap index parser
- **DoS Protection**: Memory exhaustion protection, URL length validation, date format validation (ISO 8601)
- **Path Traversal Prevention**: Block `..` sequences in file paths
- **Command Injection Fix**: xmllint now uses stdin exclusively instead of file paths
- **Input Validation**: Comprehensive validation for all user inputs - numbers (reject NaN/Infinity), dates (check Invalid Date), URLs, paths
- **XSS Prevention**: XSL URL validation to prevent script injection
- **Namespace Security**: Custom namespace validation (max 20, max 512 chars each)

### Infrastructure

- Added `lib/constants.ts` - Centralized security limits and constants
- Added `lib/validation.ts` - Comprehensive validation functions
- Added new security-related error classes

### Backward Compatibility

- ✅ **100% API compatible** with 8.0.0
- Added `XMLToSitemapItemStream.error` getter for backward compatibility (returns `errors[0]`)
- All existing valid inputs continue to work
- Only rejects invalid/malicious inputs
- Default `ErrorLevel.WARN` behavior unchanged

### Dependencies Updated

- `sax`: ^1.2.4 → ^1.4.1 (security updates)

### Files Changed

17 files changed: 2,122 additions, 245 deletions

### Testing

- All 94 existing tests passing
- No breaking changes to public API

## 8.0.0

- fix #423 via #424 thanks @huntharo - Propagate errors in SitemapAndIndexStream
- drop node 12 support

## 7.1.2

- fix #425 via #426 thanks to @huntharo update streamToPromise to bubble up errors + jsDoc
- fix #415 thanks to @mohd-akram Fix circular dependency breaking Node.js 20.6
- non-breaking updates of dependent packages

## 7.1.1

- fix #378 exit code not set on parse failure. A proper error will be set on the stream now.
- fix #384 thanks @tomcek112 parseSitemapIndex not included in 7.1.0 release
- fix #356 thanks @vandres - SitemapIndexStream now has lastmodDateOnly
- Fix #375 thanks @huntharo parseSitemap and parseSitemapIndex uncatchable errors 
- Filter out null as well when writing XML thanks @huntharo #376

## 7.1.0

- bumped types dependency for node
- bumped all dev dependencies - includes some prettier changes
- package-lock updated to version 2

## 7.0.0

### [BREAKING]

- dropped support for Node 10, added support for Node 16
- removed deprecated createSitemapsAndIndex. use SitemapAndIndexStream or simpleSitemapAndIndex
- dropped deprecated `getSitemapStream` option for SitemapAndIndexStream that does not return a write stream
- fixed invalid documentation for #357

### non-breaking

- Added option to simplesitemap `publicBasePath`: allows the user to set the location of sitemap files hosted on the site fixes [#359]
- bumped dependencies

## 6.4.0

- added support for content_loc parsing #347 and uploader info attr
- added error handler option to sitemapstream #349 Thanks @marcoreni

## 6.3.6

- bump dependencies

## 6.3.5

- Add option to silence or redirect logs from parse #337
  - `new XMLToSitemapItemStream({ logger: false })` or 
  - `new XMLToSitemapItemStream({ level: ErrorLevel.SILENT })` or 
  - `new XMLToSitemapItemStream({ logger: (level, ...message) => your.custom.logger(...message) })`

## 6.3.4

- bump dependencies
- correct return type of xmllint. Was `Promise<null>` but actually returned `Promise<void>`
- add alternate option for lang, hreflang as that is the actual name of the printed attribute

## 6.3.3

- bump ts to 4
- change file reference in sitemap-index to include .gz fixes #334

## 6.3.2

- fix unreported timing issue in SitemapAndIndexStream uncovered in latest unit tests

## 6.3.1

- fix #331 incorrect type on sourceData in simpleSitemapAndIndex.

## 6.3.0

- simpleSitemap will create the dest directory if it doesn't exist
- allow user to not gzip fixes #322

## 6.2.0

- Add simplified interface for creating sitemaps and index
- fix bug where sitemap and index stream would not properly wait to emit finish event until all sitemaps had been written
- bump deps

## 6.1.7

- Improve documentation and error messaging on ending a stream too early #317
- bump dependencies

## 6.1.6

- support allow_embed #314
- bump dependencies

## 6.1.5

- performance improvement for streamToPromise #307

## 6.1.4

- remove stale files from dist #298
- Correct documentation on renamed XMLToSitemapOptions, XMLToSitemapItemStream #297
- bump node typedef to 14.0.1

## 6.1.3

- bump node types resolves #293

## 6.1.2

- bump node types resolves #290

## 6.1.1

- Fix #286 sitemapindex tag not closing for deprecated createSitemapsAndIndex

## 6.1.0

- Added back xslUrl option removed in 5.0.0

## 6.0.0

- removed xmlbuilder as a dependency
- added stronger validity checking on values supplied to sitemap
- Added the ability to turn off or add custom xml namespaces
- CLI and library now can accept a stream which will automatically write both the index and the sitemaps. See README for usage.

### 6.0.0 breaking changes

- renamed XMLToISitemapOptions to XMLToSitemapOptions
- various error messages changed.
- removed deprecated Sitemap and SitemapIndex classes
- replaced buildSitemapIndex with SitemapIndexStream
- Typescript: various types renamed or made more specific, removed I prefix
- Typescript: view_count is now exclusively a number
- Typescript: `price:type` and `price:resolution` are now more restrictive types
- sitemap parser now returns a sitemapItem array rather than a config object that could be passed to the now removed Sitemap class
- CLI no longer accepts multiple file arguments or a mixture of file and streams except as a part of a parameter eg. prepend

## 5.1.0

Fix for #255. Baidu does not like timestamp in its sitemap.xml, this adds an option to truncate lastmod

```js
new SitemapStream({ lastmodDateOnly: true });
```

## 5.0.1

Fix for issue #254.

```sh
warning: failed to load external entity "./schema/all.xsd"
Schemas parser error : Failed to locate the main schema resource at './schema/all.xsd'.
WXS schema ./schema/all.xsd failed to compile
```

## 5.0.0

### Streams

This release is heavily focused on converting the core methods of this library to use streams. Why? Overall its made the API ~20% faster and uses only 10% or less of the memory. Some tradeoffs had to be made as in their nature streams are operate on individual segments of data as opposed to the whole. For instance, the streaming interface does not support removal of sitemap items as it does not hold on to a sitemap item after its converted to XML. It should however be possible to create your own transform that filters out entries should you desire it. The existing synchronous interfaces will remain for this release at least. Do not be surprised if they go away in a future breaking release.

### Sitemap Index

This library interface has been overhauled to use streams internally. Although it would have been preferable to convert this to a stream as well, I could not think of an interface that wouldn't actually end up more complex or confusing. It may be altered in the near future to accept a stream in addition to a simple list.

### Misc

- runnable examples, some pulled straight from README have been added to the examples directory.
- createSitemapsIndex was renamed createSitemapsAndIndex to more accurately reflect its function. It now returns a promise that resolves to true or throws with an error.
- You can now add to existing sitemap.xml files via the cli using `npx sitemap --prepend existingSitemap.xml < listOfNewURLs.json.txt`

### 5.0 Breaking Changes

- Dropped support for mobile sitemap - Google appears to have deleted their dtd and all references to it, strongly implying that they do not want you to use it. As its absence now breaks the validator, it has been dropped.
- normalizeURL(url, XMLRoot, hostname) -> normalizeURL(url, hostname)
  - The second argument was unused and has been eliminated
- Support for Node 8 dropped - Node 8 is reaching its EOL December 2019
- xslURL is being dropped from all apis - styling xml is out of scope of this library.
- createSitemapIndex has been converted to a promised based api rather than callback.
- createSitemapIndex now gzips by default - pass gzip: false to disable
- cacheTime is being dropped from createSitemapIndex - This didn't actually cache the way it was written so this should be a non-breaking change in effect.
- SitemapIndex as a class has been dropped. The class did all its work on construction and there was no reason to hold on to it once you created it.
- The options for the cli have been overhauled
  - `--json` is now inferred
  - `--line-separated` has been flipped to `--single-line-json` to by default output options immediately compatible with feeding back into sitemap

## 4.1.1

Add a pretty print option to `toString(false)`
pass true pretty print

Add an xmlparser that will output a config that would generate that same file

  cli:
    use --parser to output the complete config --line-separated to print out line
    separated config compatible with the --json input option for cli

  lib: import parseSitemap and pass it a stream

## 4.0.2

Fix npx script error - needs the shebang

## 4.0.1

Validation functions which depend on xmllint will now warn if you do not have xmllint installed.

## 4.0.0

This release is geared around overhauling the public api for this library. Many
options have been introduced over the years and this has lead to some inconsistencies
that make the library hard to use. Most have been cleaned up but a couple notable
items remain, including the confusing names of buildSitemapIndex and createSitemapIndex

- A new experimental CLI
  - stream in a list of urls stream out xml
  - validate your generated sitemap
- Sitemap video item now supports id element
- Several schema errors have been cleaned up.
- Docs have been updated and streamlined.

### breaking changes

- lastmod option parses all ISO8601 date-only strings as being in UTC rather than local time
  - lastmodISO is deprecated as it is equivalent to lastmod
  - lastmodfile now includes the file's time as well
  - lastmodrealtime is no longer necessary
- The default export of sitemap lib is now just createSitemap
- Sitemap constructor now uses a object for its constructor

```js
  const { Sitemap } = require('sitemap');
  const siteMap = new Sitemap({
    urls = [],
    hostname: 'https://example.com', // optional
    cacheTime = 0,
    xslUrl,
    xmlNs,
    level = 'warn'
  })
```

- Sitemap no longer accepts a single string for its url
- Drop support for node 6
- Remove callback on toXML - This had no performance benefit
- Direct modification of urls property on Sitemap has been dropped. Use add/remove/contains
- When a Sitemap item is generated with invalid options it no longer throws by default
  - instead it console warns.
  - if you'd like to pre-verify your data the `validateSMIOptions` function is
  now available
  - To get the previous behavior pass level `createSitemap({...otheropts, level: 'throw' }) // ErrorLevel.THROW for TS users`

## 3.2.2

- revert https everywhere added in 3.2.0. xmlns is not url.
- adds alias for lastmod in the form of lastmodiso
- fixes bug in lastmod option for buildSitemapIndex where option would be overwritten if a lastmod option was provided with a single url
- fixes #201, fixes #203

## 3.2.1

- no really fixes ts errors for real this time
- fixes #193 in PR #198

## 3.2.0

- fixes #192, fixes #193 typescript errors
- correct types on player:loc and restriction:relationship types
- use https urls in xmlns

## 3.1.0

- fixes #187, #188 typescript errors
- adds support for full precision priority #176

## 3.0.0

- Converted project to typescript
- properly encode URLs #179
- updated core dependency

### 3.0 breaking changes

This will likely not break anyone's code but we're bumping to be safe

- root domain URLs are now suffixed with / (eg. `https://www.ya.ru` -> `https://www.ya.ru/`) This is a side-effect of properly encoding passed in URLs
