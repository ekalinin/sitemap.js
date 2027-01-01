# Public API for v11

This is the approved design. All of it is built except `sitemap/live` and `sitemap sync`, which come in v11.1. The [build plan](plan.md) has the order. The signatures compile. The checks and measurements come from a throwaway prototype that isn't in this repository. Nothing ran on a real cloud service.

## The shape

One package has four entry points and a CLI. It needs Node.js 24 or later, or a runtime with the same web standards. Pick the entry point by asking what makes your sitemap change.

| Entry point | You | Main call | It holds state in |
| --- | --- | --- | --- |
| [`sitemap/xml`](types/xml.d.ts) | Convert XML | `renderSitemap()`, `readSitemap()`, `formatSitemap()` | Nothing |
| [`sitemap/files`](types/files.d.ts) | Run a job | `writeSitemap()`, `writeSite()`, `serveSitemap()` | The files |
| [`sitemap/site`](types/site.d.ts) | Answer requests | `defineSitemap()`, `byId()` | Nothing |
| [`sitemap/live`](types/live.d.ts) | Report changes | `openSitemap()` | The published sitemaps |

The [scorecard](scorecard.md) checks the design against every recorded user and constraint. The [migration guide](../../migrating.md) list what it costs.

## One owner for each fact

A review of an earlier version found 21 problems. Most came from a fact that two parts of the design both decided, or that nobody did. Now each has one owner:

| Fact | Owner | Before |
| --- | --- | --- |
| Whether to go on after a bad page | `skipInvalid` | `onIssue`, so a callback that only logged also turned off the stop |
| Which files the index lists | The files that the jobs wrote. `writeSiteIndex()` takes that list | A second look at your data, which could have changed |
| Which groups of IDs have pages | Your database, through `groups` | A guess from the highest ID |
| Who made a set of sitemaps | The file names. `sitemap-03-of-16.xml` belongs to `sitemap/live` | Nobody. Changes were lost without an error |
| What changed during a `sync()` | Whoever changed it last. `sync()` reads the published pages before your data, and leaves alone what differs afterward | `sync()`, which removed new pages |
| Which URLs to report after a retry | The message that you retry | The difference from what is stored, which is nothing the second time |
| What a name means | Its entry point. `sitemap` stays v10, and new names live elsewhere | The same entry point for both |

I compared this with a manifest: a `sitemap.json` that records all of these facts for every set. It fixes the same problems, but a one-line build becomes four calls, a job that only uploads must also be able to read, and the manifest can disagree with the files. The file names can't.

## Decisions

### Where the files are

Serve sitemaps from the root of the site. If they are in storage, have the site forward `/sitemap*` to it, which also covers `.xml.gz`. That needs nothing else from you, so it is the default and the first example.

The other choices work only after one more step, and [Google](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) ignores pages without an error if you skip it. So each result has a `Submission`:

| `sitemapBase` | `needs` | The step |
| --- | --- | --- |
| `/` | `nothing` | None |
| `https://cdn.example.com/maps/` | `robots.txt` | Add the `robotsTxt` line to the site's own `robots.txt` |
| `/maps/` | `search-console` | Submit the index in Search Console, unless every page is under `/maps/` |

`sitemap split` and `sitemap sync` print the step. The library can't check that you did it. `needs` is about pages on `hostname`. A page on another host is written, with one warning for each host.

### How to group a large site

A group must never change for a page, and the database must be able to fetch it without reading the rest. I tested five ways on 100,000 rows in SQLite:

| Group by | Files changed by one new row | By one deleted row | One group reads |
| --- | --- | --- | --- |
| Position, newest first | 11 of 11 | 5 of 10 | The table |
| Position, oldest first | 1 of 11 | 6 of 10 | The table |
| Month added | 1 of 24 | 1 of 24 | An index, if you have one |
| **ID range** | 1 of 12 | 1 of 11 | The primary key |
| Hash of the ID | 1 of 16 | 1 of 16 | The table |

- **IDs that count up:** use `byId()`, with 5,000 IDs in each sitemap. They can start anywhere.
- **Other IDs, such as UUIDs or Snowflake IDs:** use the month the page was added, with `keys` and `entries`.
- **A flat list in a job:** `writeSitemap()` cuts by position, at 45,000 pages or 50 MB. Put the oldest pages first.
- **A live set:** it uses a hash, because it reads its own files and not your database.

`byId()` asks which groups have pages, with a query such as `SELECT id / 5000 AS n, max(changed) AS lastmod FROM book GROUP BY 1`. On 1,000,000 rows in SQLite, that took about 120 ms, where `max(id)` takes almost nothing. In return, the index has dates and lists no empty sitemaps. Only the index and builds run it, and never a request for one sitemap. If your database charges for each row, keep the groups in a small table.

### What counts as an address

An address is a full `http://` or `https://` URL, or a path that starts with `/` or `./`. One rule covers the library and the CLI, and every address in an entry: the page, its images, its videos and its language links. Of 23 addresses that I tried, v10 writes 15 that this rule rejects. For example, it turns an empty string into the home page and `/\evil.example` into another website.

A few of the 15 are paths that somebody may have meant, such as `about`. They fail with a message that says to start with `/`.

### What counts as a date

W3C dates, `2026-12-01 10:00:00` as databases print it, and HTTP dates. A zone name in brackets is left out, such as the `[Europe/Paris]` that `Temporal.ZonedDateTime` prints. v10 passes everything to JavaScript, which is why it also accepts `page 7` as a date in 2001.

## Shapes I rejected

| Shape | Why not |
| --- | --- |
| A manifest for every set | See above |
| One object with a method for each job | An edge bundle would load `node:fs`, and `sitemap/live` couldn't ship later |
| A typed location, where you state `robotsTxt: 'updated'` | Everybody writes a line that says nothing, and the compiler accepts false claims |
| One hash layout for every set, so that `sync` could change any of them | It needs all pages before it can write the first file, and a small site could no longer have one `sitemap.xml` |

## The CLI

It has [eight commands](cli.md): `write`, `read`, `check`, `diff`, `split`, `sync`, `build` and `serve`.

- **Add a page:** `echo URL | sitemap write s.xml - -o s.xml`. One command reads and writes, so if it can't read `s.xml`, it leaves it alone.
- **Remove pages:** `sitemap read s.xml | grep -vF /old | sitemap write -o s.xml`. If `read` fails, it prints nothing, and `write` refuses an empty list.
- **Don't group commands in braces before `write`.** The shell hides a failure inside them.
- **Parallel builds:** each `build --part 2/8` prints its files. Pass those lists to `build --finish`.
- **`sync` refuses sitemaps that `split` made**, unless you add `--take-over`.
- **An index prints `{"sitemap": …}`**, not `{"url": …}`. Otherwise `read | write` would make a sitemap of sitemaps.
- **Exit status:** 0 is fine, 1 is a problem in the data or a difference, and 2 means it couldn't run. For `diff`, a file that it can't read is 2.

## What the prototype settled

| Question | Result | Decision |
| --- | --- | --- |
| Can `writeSitemap()` mean "pages in, XML out"? | v10 code raised no error and wrote no files | It keeps today's meaning. The low-level writer is `formatSitemap()` |
| Should a request check its key against `keys()`? | That costs one extra query for every request. Without it, an unknown key still gets a 404 | It calls only `entries(key)`. The key is untrusted. `byId()` rejects made-up keys before your query runs |
| Can `write()` hand over a stream? | A stream uploads without a length, and S3 and R2 need one | It hands over bytes. One file is in memory at a time, 50 MB at most |
| Does the live set need a modified time from storage? | No. With a write time inside each file, a rerun repaired the index, and 8 writers kept every page | `Store` has two methods, and `put()` returns `false` on a conflict |
| What does `sync()` cost now that it reads the published pages first? | For 1,000,000 URLs with dates, one run peaked at 519 MB for a new set, 987 MB for an existing one, and 384 MB for one of eight parts | `part` divides it |

## Behavior the types can't show

- **A dropped page stops the run**, unless you pass `skipInvalid`. Other problems go to `onIssue`, or to `console.warn`.
- **If every page of a run is unusable, the run stops anyway.** So a renamed column gives you an error and not an empty sitemap. A run is one call. In a build, one bad row that is alone in its group costs you that sitemap and not the whole site. A request for that sitemap fails, because one request can't see the other groups.
- **A bad value costs as little as possible.** A bad optional value is left out. A video, image, link or news entry that can't do without the value is left out as a whole, and the page stays. A video title over 100 characters or a description over 2,048 is written, with a warning.
- **Reading a sitemap is the opposite.** It goes on after bad data, because the sitemap may not be yours to fix. It fails if the document isn't a sitemap or an index, such as a maintenance page. Otherwise, copying one would replace a good sitemap with an empty one.
- **A list is your own input**, so `readLines()` stops at a line that it can't read, unless you pass `skipInvalid`.
- **Every problem has a line.** The readers put it in the `Issue`. A problem that shows up only when you write has the last line that `onLine` got, because a writer finishes one entry before it asks for the next.
- **`apply()` reports every page that you named**, so a retried message can notify search engines twice, but never not at all.
- **`sync()` needs data that is newer than the last `apply()`.** Read it inside the function that you pass. With eight writers at the same time, that lost no pages in 20 runs. With a list that was made before the sync, 120 of 1,600 new pages went missing.
- **A `sync()` that fails partway** throws `UnfinishedSync`, with the URLs it had stored. If the process is stopped, that list is lost.
- **`site.fetch` doesn't share work between simultaneous requests**, because [Workers forbids it](https://developers.cloudflare.com/workers/observability/errors/).
- **`part` picks sitemaps by a hash of the name**, so a new key never moves another sitemap to a different job. A key that is added while the jobs run may wait for the next run.
- **`sitemap/files` loads `node:fs` only if you pass `dir`.** I haven't tested this on an edge runtime. None of the entry points need Node.js types.

## Changes to earlier issues and pull requests

| Issue or PR | Before | Now |
| --- | --- | --- |
| [Issue 611](https://github.com/ekalinin/sitemap.js/issues/611) | `createSitemapHandler({ sitemaps, entries })` returns a function | `defineSitemap()` with the same two callbacks for each named sitemap. It also drives builds and the CLI |
| [Issue 612](https://github.com/ekalinin/sitemap.js/issues/612) | `write(name, content)` gets a `Readable` | It gets bytes |
| [PR 618](https://github.com/ekalinin/sitemap.js/pull/618) | `sitemapHostname` | Fine for v10. `sitemapBase` replaces it later |
| [PR 619](https://github.com/ekalinin/sitemap.js/pull/619) | More return types for `getSitemapStream` | Fine for v10. v12 removes `getSitemapStream` |
