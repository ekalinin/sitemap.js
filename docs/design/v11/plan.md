# Build plan for the redesign

This plan builds the [approved design](README.md) in 12 pull requests for v11, and one for v12.

v11.0 adds three entry points and seven commands, and v11.1 adds one of each: `sitemap/live` and `sync`. Everything that you import from `sitemap` today, and every v10 flag, keeps working, apart from the breaking changes that the changelog already lists. v12 removes the old parts.

## Order

| PR | What it adds | Waits for | Maintainer review before merge |
| --- | --- | --- | --- |
| P1 | The design, in `docs/design/v11/` | | Yes |
| P2 | Node.js 24 as the minimum | | |
| P3 | `sitemap/xml`, writing | P1, P2 | |
| P4 | `sitemap/xml`, reading | P3 | |
| P5 | `sitemap/files`: `writeSitemap()` | P3 | |
| P6 | `sitemap/site`: `defineSitemap()`, `byId()`, `nodeHandler()` | P3 | |
| P7 | `writeSite()`, `writeSiteIndex()` | P5, P6 | |
| P8 | `serveSitemap()` | P5, P6 | |
| P9 | Commands `write`, `read`, `check`, `diff`, `split` | P4, P5 | Yes |
| P10 | Commands `build`, `serve` | P7, P9 | Yes |
| P11 | Docs, examples and deprecations | P8, P10 | Yes |
| | **Release v11.0** | P11 | A maintainer releases it |
| P12 | `sitemap/live` and the `sync` command | P4, P9, v11.0 | Yes |
| | **Release v11.1** | P12 | A maintainer releases it |
| P13 | v12: remove what is deprecated | v11.1 has been out long enough | Yes |

P4, P5 and P6 can run at the same time, and so can P7, P8 and P9 once the PRs they wait for are in. Each branches from `master`, not from another PR.

## Why `sitemap/live` waits for v11.1

- **It carries the most risk.** Several writers can change the same files at the same time, so a mistake loses pages.
- **It isn't proven on real storage.** It depends on how S3 and R2 refuse conflicting writes. Testing that needs an account from a maintainer.
- **Nothing in v11.0 needs it.** It has its own entry point and its own command, so adding them later breaks nothing.

Without the split, v11.0 would have to wait for that test.

## Before P2

- [ ] Merge or close [PR 619](https://github.com/ekalinin/sitemap.js/pull/619). It fixes a v10 function, which v11 keeps.

These issues belong to the plan:

| Issue | Where it fits |
| --- | --- |
| [Issue 611](https://github.com/ekalinin/sitemap.js/issues/611) | P6 builds it. `defineSitemap()` replaces the earlier `createSitemapHandler()` |
| [Issue 612](https://github.com/ekalinin/sitemap.js/issues/612) | P5 builds it, in `sitemap/files` |
| [Issue 614](https://github.com/ekalinin/sitemap.js/issues/614) | P8 builds it, in the new `serveSitemap()`. The v10 one stays as it is |
| [Issue 610](https://github.com/ekalinin/sitemap.js/issues/610) | It isn't part of the plan. Its recipe helps v10 users now |

## Rules for every PR

- **New code goes in its own folders:** `lib/xml/`, `lib/files/`, `lib/site/`, `lib/live/` and `lib/cli/`. The entry point `sitemap/xml` is `lib/xml/index.ts`, and so on.
- **New code imports nothing from the v10 files except `lib/constants.ts`.** I traced the imports: every other v10 file that the base could use loads `node:path` or `node:url`, or changes with v10's error levels. This costs a second field table until v12, and makes P13 a deletion.
- **`index.ts` and the v10 files in `lib/` don't change**, apart from the `@deprecated` tags in P11.
- **The prototype is evidence, not a source.** It isn't in this repository. Where a step says to port a check of the new behavior, write it in `tests/` from the description here and in the design. v10's checks are already in `tests/`.
- **Don't release from `master` between P3 and P11.** The entry points are incomplete until then.
- **Every PR that changes the package updates the changelog**, and passes `npm run test:full`, `npm run test:exhaustive` and `npm run test:memory`. CI covers Linux and Windows. It has no macOS job, so run the suite there by hand.
- **Compare new code with v10 in one build**, on the same computer and in the same session. P3 adds `bench/against-v10.mjs` for that, and it exits with 1 past a limit.
- **`npm run bench:compare` compares two commits**, so it can't run a function that `master` lacks, and it exits with 0 even after a slowdown. Use it for v10 scenarios, and read its report.

## P1. Record the design

- [ ] **Files:** `docs/design/v11/`. `docs/design/users-and-constraints.md` doesn't change.
- [ ] **Change:** add the design, the breaking changes, the scorecard, this plan, the signatures and the CLI's help. Leave out the prototype.
- [ ] **Result:** somebody who builds P5 in another checkout can read what to build.
- [ ] **Unit:** none. **Live:** every link opens. **Speed:** none.

## P2. Node.js 24

- [ ] **Files:** `package.json`, `package-lock.json`, `.github/`, `README.md`, `CHANGELOG.md`.
- [ ] **Change:** `engines.node` is `>=24.0.0`, CI drops 22.x, and `@types/node` drops `^22`.
- [ ] **Result:** npm warns on Node.js 22.
- [ ] **Unit:** the whole suite passes on 24.x and 26.x.
- [ ] **Live:** install the packed file with Node.js 24.0.0, and import it. If 24.0.0 lacks something the design uses, raise the minimum here.
- [ ] **Speed:** none. No code changes.

## P3. Write XML

- [ ] **First, make tests in folders run.** `npm test` and `npm run test:coverage` look only at `tests/*.test.ts`. Change both to `"tests/**/*.test.ts"`, with the quotes, so that Node.js finds the files on every system. Add a failing test in `tests/xml/`, see both commands fail, and remove it.
- [ ] **Files:** `lib/xml/`, `package.json` for the `./xml` export and the test scripts, `tests/xml/`, `tests/import-cycles.test.ts`, `bench/against-v10.mjs`, `bench/README.md`.
- [ ] **Change:** the entry types, `parseAddress`, `parseDate`, one table for video, image, news and link fields, the check for `skipInvalid` and `onIssue`, `formatSitemap()`, `formatIndex()` and `renderSitemap()`. The table drives writing here and reading in P4.
- [ ] **Result:** `import { renderSitemap } from 'sitemap/xml'` gives a sitemap with every supported field.
- [ ] **Unit:** port the checks for addresses, dates, bad pages, other hosts and file names passed as lists. The address rule covers images, videos and links. A video or news entry without a required field goes as a whole, and `xmllint` accepts what is left. A long title stays. The problems of one entry are reported before the next entry is asked for. Check that the types match [the signatures](types/xml.d.ts), and that they need no Node.js types. A test walks the imports and fails if `sitemap/xml` reaches a `node:` module.
- [ ] **Live:** `xmllint` accepts a sitemap with every field against the schemas in `schema/`, as `npm run test:schema` does for v10. Bundle it for a Workers runtime, run it there and get the same XML.
- [ ] **Speed:** `bench/against-v10.mjs` runs `formatSitemap()` and v10's `SitemapStream` in turns, each in a new process, with plain pages and with rich ones. One sitemap holds 50,000 pages, so a process writes that several times. It exits with 1 if the median is more than 10% slower, or uses over 10% more memory. Prove it: v10 against itself passes, and a copy with a delay fails.

## P4. Read XML

- [ ] **Files:** `lib/xml/`, `tests/xml/`, `bench/against-v10.mjs`.
- [ ] **Change:** `readSitemap()`, `readIndex()`, `readSet()` and `readLines()`.
- [ ] **Result:** what you read can be written back, and gives the same XML.
- [ ] **Unit:** port v10's parser and parser security cases that still apply. Reading goes on after bad data, gives empty lists for missing fields, also for `tag` in a video, and fails past 50,000 entries in one sitemap. A web page, a feed and a wrong namespace fail. `readSet()` skips a sitemap when `open` returns `undefined`. Every problem has the right line, also if the text arrives in small chunks. The 21,753 videos in `tests/mocks/perf-data.xml` survive reading and writing.
- [ ] **Live:** read the sitemaps of three public sites, one of them compressed. `readSet()` finds as many `<loc>` tags as `xmllint` counts.
- [ ] **Speed:** `bench/against-v10.mjs`, with `readSitemap()` against `XMLToSitemapItemStream`, and `readIndex()` against `XMLToSitemapIndexStream`. The limits are the same as in P3.

## P5. Write a list to files

- [ ] **Files:** `lib/files/`, `package.json` for the `./files` export, `tests/files/`, `bench/`.
- [ ] **Change:** `writeSitemap()` with `dir` or `write`, splitting by pages and by bytes, `gzip`, and `Submission`. Unchanged files aren't touched.
- [ ] **Result:** the same files and names as v10, with dates in the index.
- [ ] **Unit:** the acceptance criteria of issue 612. Port the checks for `gzip`, byte limits and `Submission`.
- [ ] **Live:** upload 100,000 pages to an S3-compatible server, and read the set back from it. Make the third upload fail, and check that the index isn't there.
- [ ] **Speed:** `bench/against-v10.mjs`, with both `writeSitemap()` functions and 1,000,000 pages. v10 used 219 MB in an earlier run. The limits are the same as in P3. Add the path to `npm run test:memory`.

## P6. Answer requests

- [ ] **Files:** `lib/site/`, `package.json` for the `./site` export, `tests/site/`, `bench/scenarios/`.
- [ ] **Change:** `defineSitemap()`, `byId()` and `nodeHandler()`, with `ETag`, `If-None-Match`, `version` and `HEAD`.
- [ ] **Result:** one definition answers on Node.js, Express and Workers.
- [ ] **Unit:** the acceptance criteria of issue 611. Port the checks for `byId()`, made-up keys and `maxAge`. A test counts database reads: one group for each request, and none for a 304 with `version`.
- [ ] **Live:** run the example in Express and in a Workers runtime. Crawl from the index with two servers whose data differs, and find every page once.
- [ ] **Speed:** CPU for one sitemap in the Workers runtime, at 1,000, 5,000 and 10,000 pages. In the throwaway version, on an Apple computer, 10,000 took 10.9 ms and 5,000 took 5.4 ms. The free plan allows 10 ms. If 10,000 doesn't fit, the default `size` becomes 5,000. **Settle this here, because changing it later moves pages.** Settled: with the finished code, 10,000 took 12.5 ms and 5,000 took 6.1 ms, so the default is 5,000.

## P7. Write a site to files

- [ ] **Files:** `lib/files/`, `tests/files/`.
- [ ] **Change:** `writeSite()` and `writeSiteIndex()`.
- [ ] **Result:** parallel jobs build one site, and the index lists only what they wrote.
- [ ] **Unit:** port the checks for parts in either order, with a key added in between. With `skipInvalid`, a group with only one bad row isn't written or listed, and the build goes on. If no group has a usable page, it fails.
- [ ] **Live:** eight processes build 1,000,000 pages. Every file that the index lists exists, and every page is in it once. Stop one process, run its part again, and get the same result.
- [ ] **Speed:** one process holds one sitemap at a time. Fails if peak memory grows by over 10% from 100,000 to 1,000,000 pages. **Measured, and over the limit:** the peak grew from 77 MB to 142 MB, and leveled off at about 183 MB from 2,000,000 pages. What the process holds after a garbage collection stayed at about 7.5 MB, so the growth is garbage that V8 hasn't collected yet. `bench/memory-bound.mjs` now runs 1,000,000 pages with a 64 MB heap.

## P8. Serve a list

- [ ] **Files:** `lib/files/`, `tests/files/`, `bench/against-v10.mjs`.
- [ ] **Change:** `serveSitemap()` with `onRefreshError`, and the behavior from issue 614.
- [ ] **Result:** the same call as v10, with conditional requests.
- [ ] **Unit:** port v10's `serveSitemap()` tests, and the acceptance criteria of issue 614.
- [ ] **Live:** run it in Express with a database that goes down after the first request. Visitors still get the last copy, and the callback gets the error.
- [ ] **Speed:** `bench/against-v10.mjs`, with both `serveSitemap()` functions and a 41 MB sitemap. Fails at over 10% more memory.

## P9. Commands for lists

- [ ] **Files:** `cli.ts`, `lib/cli/`, `tests/cli/`, `bench/scenarios/cli.mjs`.
- [ ] **Change:** if the first argument is a command name, the new code runs. Anything else goes to the v10 code, unchanged. v10 flags don't print a note until P11.
- [ ] **Result:** `sitemap write urls.txt -o sitemap.xml` works, and so does every v10 command line.
- [ ] **Breaks:** `sitemap read`, where `read` is a file with that exact name. Add it to the changelog.
- [ ] **Unit:** v10's CLI tests pass without edits. Port the 39 command lines from the prototype. `check --format github` marks the right line, also after a page without a URL. `write --skip-invalid` goes on after broken JSON.
- [ ] **Live:** port the 13 jobs and the shell checks, and run them on the packed file. Run the pipes on Linux and macOS, and the commands on Windows.
- [ ] **Speed:** `npm run bench:compare -- --only cli-startup`. The report shows at most 10% more time.

## P10. Commands for sites

- [ ] **Files:** `lib/cli/`, `tests/cli/`.
- [ ] **Change:** `build`, with `--part` and `--finish`, and `serve`.
- [ ] **Result:** the config that answers requests also builds files.
- [ ] **Unit:** port the check for parts and `--finish`.
- [ ] **Live:** follow the tutorial from an empty folder, with the packed file.
- [ ] **Speed:** none. P7 measures the work.

## P11. Docs and deprecations

- [ ] **Files:** `README.md`, `api.md`, `examples/`, `docs/`, `index.ts` and v10 files in `lib/` for `@deprecated` tags only, `cli.ts` for the note, `CHANGELOG.md`.
- [ ] **Change:** the README starts with the four questions that pick an entry point. Add the tutorial, a migration guide from the [breaking changes](breaking-changes.md), and examples with the new functions. Each `@deprecated` tag names the replacement.
- [ ] **Result:** an editor strikes through v10 names, and v10 flags name the new command on standard error.
- [ ] **Unit:** a test fails if a v10 name has no replacement or tag.
- [ ] **Live:** run every example. Take three public projects that use v10, build them against the packed v11 file without changing their code, then migrate one with the guide.
- [ ] **Speed:** a full `npm run bench:compare` shows no regression in any v10 scenario.

## P12. Change single pages

- [ ] **Files:** `lib/live/`, `lib/cli/`, `package.json` for the `./live` export, `tests/live/`, docs.
- [ ] **Change:** `openSitemap()` with `apply()` and `sync()`, `folderStore()`, `UnfinishedSync` and the `sync` command.
- [ ] **Result:** one changed page rewrites one sitemap and the index.
- [ ] **Unit:** port the checks for taking over, overlapping changes and retries, and the test with eight writers and a `sync()`, with no lost pages.
- [ ] **Live:** run eight writers and a `sync()` against real S3 or R2, because the design depends on how they refuse a write. This needs an account from a maintainer. No page is lost, and stopping a writer leaves a set that the next run repairs.
- [ ] **Speed:** `sync()` of 1,000,000 pages. The throwaway version peaked at 987 MB. Fails above that.

## P13. v12

- [ ] **Files:** deletes `index.ts` and the v10 files in `lib/`, their tests and the v10 part of `cli.ts`.
- [ ] **Change:** the `sitemap` entry point goes away, and old flags fail with the new command's name.
- [ ] **Result:** one way to do each job.
- [ ] **Unit:** the tests in the new folders pass without edits.
- [ ] **Live:** migrate the other two projects from P11 with the guide.
- [ ] **Speed:** `startup`, against v11. It shouldn't be slower.

## What stays unproven

| Question | Settled in |
| --- | --- |
| Whether 5,000 pages fit in the free Workers CPU limit on Cloudflare's own computers. In the Workers runtime on an Apple computer, they took 6.1 ms of the 10 ms | Open |
| Whether the new writer and reader are as fast as v10. With 50,000 plain pages, the throwaway writer was 20% faster and used 21% more memory, and the throwaway reader was 45% slower | P3, P4 |
| How S3 and R2 refuse conflicting writes in practice | P12 |
| Linux and Windows. The prototype ran only on macOS | P2 onward, in CI |
| Lambda and Vercel. No PR tests them | Open |
| How long v11 should be out before v12 | A maintainer's decision, before P13 |
