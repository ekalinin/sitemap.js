---
name: verify-sitemap-serving
description: Exhaustively checks how serveSitemap replaces its copies (refresh, shared runs, keeping the previous copy, deleting old ones, failures, timeouts, deleted temporary files) across every order of events within a bound. Use when changing lib/sitemap-serve.ts, when changing what writeSitemapFiles in lib/sitemap-write.ts returns, throws, or leaves on disk, or when upgrading the minimum Node.js version.
---

# Verify sitemap serving

`serveSitemap` promises that a crawler can fetch every sitemap its index lists, even if a refresh replaces the files in the meantime. If that breaks, search engines get errors for part of a site, and those pages go missing from search with nothing in the logs.

[check.mjs](check.mjs) runs the compiled handler and the compiled writer, not a model of them. It replaces the file system, the clock, gzip, and the response with stand-ins, lets outside events happen one at a time, and tries every order of those events within the bounds below.

## Run the check

From the repository root, with dependencies installed:

```bash
npm run build && node .claude/skills/verify-sitemap-serving/check.mjs
```

The check reads `dist/`, so always build first. It needs only Node.js and takes about a minute. `--code` skips the broken variants, and `--variants` runs only those.

| Exit code | Meaning |
| --- | --- |
| 0 | Every property holds and every broken variant is caught. This is the expected result today. |
| 1 | New violation, missed or stale variant, a known finding that no longer occurs, or an error in the check itself. |
| 2 | Only known findings. |

## Does my change need this check?

The check covers this code:

| Code | What it covers |
| --- | --- |
| [lib/sitemap-serve.ts](../../../lib/sitemap-serve.ts) | `generate`, `refresh`, `getCopy`, `openFile`, and the handler's answers to `GET` requests that accept gzip. |
| [lib/sitemap-write.ts](../../../lib/sitemap-write.ts) | `writeSitemapFiles`, as `generate` uses it: what it returns, and what it does when `entries` fails, the signal aborts, or its folder disappears. |

Last confirmed against the code at commit `b866cd1`. To see what changed since then:

```bash
git diff b866cd1 -- lib/sitemap-serve.ts lib/sitemap-write.ts
```

## Properties

A copy is one generated set of files. A run is one call to `generate`.

| Name in the output | Promise | Harm if it breaks |
| --- | --- | --- |
| `listed-stays-served` | A sitemap that an index lists is served until a second refresh after that index finishes. | Crawlers get 404 for part of the site. |
| `right-content` | A response is one complete file from a copy that was current during the request. Only a numbered sitemap can come from the copy before it. | Crawlers read old, mixed, or truncated data. |
| `never-fails` | Once a copy exists, no request gets 500, and `/sitemap.xml` never gets 404. Deleted temporary files never cause a 500, even in the first run. If nothing fails, nothing is logged as an error. | A database outage or a system cleanup takes the sitemap down. |
| `one-run` | Runs never overlap, and one starts only when there is no copy or the copy is due. A run whose folder was deleted can start again. A failed refresh waits before the next try. | Every request queries the whole database. |
| `recovers` | Once everything works again and `maxAge` passes, a new copy is served. | The sitemap stays old until the process restarts. |
| `two-copies` | When idle, at most two copies are on disk. | The disk fills up. |
| `no-hang` | Once every outside event has happened, every request has a full answer and no run is in progress. | Requests hang. |
| `no-leak` | Every file that a request opens is closed. | File descriptors leak. |
| `no-crash` | No error escapes the handler. | The user's server crashes. |

## Known findings

None. If the check finds a bug that you can't fix yet, add its `property | fault | cause` key to `KNOWN_FINDINGS` in `check.mjs`, and describe it here. A known finding hides other violations with the same key, so delete the entry when you fix the bug.

## Read a failure

A `FAIL` line reads `property | fault | cause`, where some properties have no cause. It is followed by the shortest order of events, among those the check recorded, that breaks the property.

1. Follow the numbered steps through `lib/sitemap-serve.ts`. `entries() returns 3 pages for copy 1` also means that the writer finished the files of copy 1 and the handler started to use them.
2. Reproduce the steps with a real server in a scratch script. Control the order with a slow `entries` function and a short `maxAge`. To delay one `open()` or `rm()`, replace it on the default export of `node:fs/promises` and call `syncBuiltinESMExports()` from `node:module`.
3. If the real run misbehaves too, the code has a bug. Fix the code, not the property.
4. If the real run can't reach those steps, a stand-in or an action in `World` allows something Node.js doesn't. Fix `check.mjs`, and say what was unrealistic in a comment.

Other results:

- `MISSED`: the check no longer notices a deliberately broken variant, so a pass proves less than it claims. First make sure that the variant still changes behavior.
- `STALE`: a variant's `find` text no longer appears exactly once in `dist/lib/sitemap-serve.js`. Update `VARIANTS` to break the same step in the new code.
- `Update STAND_INS`: an import changed in one of the two files. A new import that reaches the disk, the clock, or the network needs a stand-in too, even if nothing reports it.
- `checker bug`: the same events led to different results. Something real got past the stand-ins, or `key()` leaves out a value that matters.

## Update after an intended change

1. Change the property or action in `check.mjs` that describes the old behavior. `observe`, `answered`, and `finish` hold the properties.
2. If the handler has a new variable that lasts between requests, add it to the `probe` in `STAND_INS` and to `key()`. Otherwise the check treats different states as equal and skips some.
3. If the change adds a step that a mistake could break, add a variant that breaks it.
4. If you changed `key()`, run the check with `--no-merge`. It explores a small bound with and without merging equal states, and both must find the same violations.
5. Run the full check. Every variant must be `CAUGHT`.
6. Confirm that the tables above still describe the code, then replace both mentions of the commit in this file. Don't move the commit forward for any other reason.

## Scope

A pass covers every order of events with the clients, page counts, and faults in `CONFIGS`:

- Three clients with no fault, or two clients with at most one fault. A crawler requests the index and then the last sitemap it lists. A visitor requests only `/sitemap.xml`.
- `maxAge` passing two or three times, so up to three refreshes after the first run.
- Sites that change between one, two, and three sitemaps, with one page each. With three clients or a fault, one and three only.
- These faults: `entries()` fails, never answers, or answers after the timeout; deleting an old copy fails; a cleanup deletes the temporary folder or one file of the current copy; a client disconnects.

One step is one outside event plus everything Node.js runs before the next `setImmediate`. The writer's own file operations happen inside one step, because no request can see a copy until the run finishes.

The check doesn't cover:

- Two or more faults in one run, more clients, or more refreshes. A pass is not a proof for every size.
- A crawl that a refresh interrupts. The numbered sitemaps are replaced in place, so a page that moves from a sitemap not yet read to one already read is missed until the next crawl. The handler doesn't promise otherwise.
- Faults in the middle of the writer's file operations, such as a full disk.
- Windows, where deleting a file that is open behaves differently.
- Slow clients, `HEAD`, uncompressed responses, response headers, and `publicBasePath`. `tests/sitemap-serve.test.ts` covers all but the first.
- Deleting the temporary folder when the process exits.
