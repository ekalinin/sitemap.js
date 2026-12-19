---
name: verify-sitemap-rotation
description: Exhaustively checks sitemap rotation in SitemapAndIndexStream (per-file item limit, closing one sitemap before starting the next, failure and destroy handling) across every order of events within a bound. Use when changing lib/sitemap-index-stream.ts, SitemapStream's write/flush/error behavior, or limit validation, or when upgrading the minimum Node.js version.
---

# Verify sitemap rotation

`SitemapAndIndexStream` promises that each sitemap holds at most `limit` items and is fully written before the next one starts. If that breaks, users publish oversized, truncated, or missing sitemaps while the stream reports success.

[check.mjs](check.mjs) runs the compiled stream, not a model of it. It drives real `SitemapStream` and `fs.WriteStream` objects over a fake `fs` whose operations finish or fail when the checker says so, and tries every order of those events within the bounds below.

## Run the check

From the repository root, with dependencies installed:

```bash
npm run build && node .claude/skills/verify-sitemap-rotation/check.mjs
```

The check reads `dist/`, so always build first. It needs only Node.js. `--code` skips the broken variants, and `--variants` runs only those.

| Exit code | Meaning |
| --- | --- |
| 0 | Every property holds and every broken variant is caught. |
| 1 | New violation, missed or stale variant, or a known finding that no longer occurs. |
| 2 | Only known findings. |

## Does my change need this check?

The check covers this code:

| Code | What it covers |
| --- | --- |
| [lib/sitemap-index-stream.ts](../../../lib/sitemap-index-stream.ts) | All of `SitemapAndIndexStream`: the constructor's limit check, `_transform`, `closeCurrentSitemap`, `writeItem`, `_flush`, `_destroy`, `createSitemap`, and `addToIndex`. Also `SitemapIndexStream`'s `_transform` and `_flush` for valid and invalid index URLs. |
| [lib/sitemap-stream.ts](../../../lib/sitemap-stream.ts) | `SitemapStream`'s `_transform` and `_flush`, as the rotation code uses them. |
| [lib/validation.ts](../../../lib/validation.ts) | `validateLimit`, for the values in `LIMIT_VALUES`. |

Last confirmed against the code at commit `8151603`. To see what changed since then:

```bash
git diff 8151603 -- lib/sitemap-index-stream.ts lib/sitemap-stream.ts lib/validation.ts
```

## Properties

| Name in the output | Promise | Harm if it breaks |
| --- | --- | --- |
| `limit` | No file holds more than `limit` items, and sitemaps are numbered 0, 1, 2, and so on. | Search engines reject oversized files. |
| `finish-before-next` | `getSitemapStream(i + 1)` runs only after file `i` is fully written. | Callers upload or read a truncated file. |
| `complete-output` | If the stream ends successfully, the files hold every item once and in order, and the index lists every file. | Pages go missing with no error. |
| `no-false-failure` | If nothing outside the stream fails, the stream succeeds. | Valid input produces an error instead of a sitemap. |
| `no-hang` | Once every outside event has happened, the stream has succeeded, failed, or been destroyed by the caller. | The process hangs, or exits with no error. |
| `no-leak` | Once the stream closes, every sitemap and file it opened is closed. | File descriptors leak. |
| `no-crash` | Failures arrive as one `error` event, never as an uncaught exception. | The user's process crashes. |
| `stopped-stays-stopped` | A destroyed stream never starts another sitemap. | Stray files appear after cancellation. |

## Known findings

None. If the check finds a bug that you can't fix yet, add its `property | fault` key to `KNOWN_FINDINGS` in `check.mjs`, or its value to `KNOWN_LIMIT_FINDINGS`, and describe it here. A known finding hides any other violation of the same property under the same fault, so delete the entry when you fix the bug.

## Read a failure

A `FAIL` line names the property and the injected fault, then lists the shortest order of events that breaks it.

1. Follow the numbered steps through `lib/sitemap-index-stream.ts`.
2. Reproduce the steps with a real `createWriteStream` in a scratch script. If the real run misbehaves too, the code has a bug. Fix the code, not the property.
3. If the real run is fine, the fake `fs` or an action in `runOnce` allows something Node.js doesn't. Fix `check.mjs`, and say what was unrealistic in a comment.

`MISSED` means the check no longer notices a deliberately broken variant, so a pass proves less than it claims. `STALE` means a variant's `find` text no longer appears exactly once in `dist/lib/sitemap-index-stream.js`. Update `VARIANTS` to break the same step in the new code.

## Update after an intended change

1. Change the property or action in `check.mjs` that describes the old behavior.
2. If the change adds a step that a mistake could break, add a variant that breaks it.
3. Run the full check. Every variant must be `CAUGHT`.
4. Confirm that the tables above still describe the code, then replace both mentions of the commit in this file. Don't move the commit forward for any other reason.

## Scope

A pass covers every order of events with:

- 0 to 4 items and a limit of 1 or 2.
- `highWaterMark` of 1 on `SitemapStream`, where each write waits for `drain`, and the default.
- At most one fault per run: a failed open, write, or close; a destroyed write stream, `SitemapStream`, or outer stream; an item with a relative URL; or a `getSitemapStream` callback that throws or returns an invalid index URL.
- `ErrorLevel.THROW`, and a reader that always consumes the index.

One step is one outside event plus everything Node.js runs before the next `setImmediate`. Node.js runs `nextTick` and promise callbacks before the next I/O event, so I/O can't interleave inside a step.

The check doesn't cover:

- Calls made from a microtask or `nextTick` callback in the middle of a step.
- Two or more faults in one run, or larger sizes. A pass is not a proof for every size.
- Other limits, beyond one fault-free run for each value in `LIMIT_VALUES`.
- Streams between the sitemap and the write stream, such as `createGzip()`, or a tuple with no write stream.
- The content of the XML beyond `<loc>` values and closing tags.
