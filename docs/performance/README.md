# Performance measurement

This page explains why sitemap.js measures performance the way it does, and
what the numbers can and can't tell you. For options and verdicts, see the
[benchmark instructions](../../bench/README.md).

| Question | Where to look |
|---|---|
| Did a change affect speed, memory, or output? | [`npm run bench:compare -- <ref>`](../../bench/README.md#check-whether-a-change-affects-speed-memory-or-output) |
| Does a pull request have a large effect on speed? | [The **Benchmark** check in CI](../../bench/README.md#read-the-pull-request-report) |
| Do the streaming pipelines still use bounded memory? | [`npm run test:memory`](../../bench/README.md#check-that-streaming-uses-bounded-memory) |
| Do these commands still catch problems? | [`npm run bench:selftest`](../../bench/README.md#check-that-these-commands-still-catch-problems) |

CI uses a 5% threshold and only reports, because hosted runners are noisy. A
change under about 7% to 15% can read "inconclusive" there, and one under 5% "no
change". The self-test plants known faults, such as a slowdown of 20% to 25%. It
proves that the commands catch large faults, not how small a change they detect.
All 11 cases passed three times each on macOS and hosted Linux ([PR 550](https://github.com/ekalinin/sitemap.js/pull/550)).

All measurements are from 2026-12-19. GitHub deletes hosted run logs after 90
days. "Measured locally" means on an Apple M5 Pro, with no public samples.

## Design choices

- **Compare two builds on one machine, and store no history.** Hosted runners use
  different CPU models. One commit took 259 to 417 ms in six runs (`generate-urls`,
  [PR 549][pr-549]). So stored results can't reliably show a 5% slowdown.
- **Build both sides in sibling folders.** On macOS, the folder that holds a
  build can change its numbers. Copies of one build used 53.5 MB in one folder
  and 57.6 MB in another (`startup`, measured locally). The cause is unknown. In
  sibling folders, `startup` memory differed by at most 0.1% in
  [three runs][results]. To test a folder, copy `dist/`, `node_modules/`, and
  `package.json` into it, then run
  `hyperfine -N 'node bench/scenarios/startup.mjs --lib <folder>'`.
- **Swap which side goes first.** A change in load then affects both sides.
- **Use a threshold, and say "inconclusive".** A planted slowdown raised
  `parse-xml` CPU time by 2.1% to 2.6%. The interval, which is the likely range of
  the change, crossed the 2% threshold each time. So all three runs said
  "inconclusive", not "no change" ([results][results]).
- **Hash the output.** Item counts stay the same if the library stops escaping
  XML, corrupts a URL, or drops one item and duplicates another. The hashes
  differed for all three ([PR 547](https://github.com/ekalinin/sitemap.js/pull/547)).
- **Check backpressure directly.** Backpressure makes a stream wait while its
  target is busy. Three planted streams that ignored it stayed within the heap and
  Buffer limits. With a stalled target, they accepted all 3,000 items, but working
  streams stopped within 1,472 ([fault run][faults]).
- **Judge by wall time.** A planted slowdown raised wall time by 4.8% to 5.0%,
  but CPU time by only 2.9% to 3.2% (`generate-urls`, [results][results]).

## What `bench:compare` can detect

- On an Apple M5 Pro at 2%, three of three runs flagged slowdowns of about 5% in
  `generate-urls` and `parse-xml`, and 4 MB of extra memory in `cli-startup`. A
  full run took 92 seconds ([results][results]).
- On hosted Linux at 5%, three of three runs flagged a slowdown of 9.0% to 9.7%
  in `generate-urls`. The CI job took 3 to 5 minutes ([PR 549][pr-549]).
- Three runs on each with unchanged code gave no regressions or improvements.

This table estimates the smallest wall time slowdown that 20 rounds flag 90% of
the time, for the typical scenario and then the least sensitive one:

| Machine | 2% threshold | 5% threshold |
|---|--:|--:|
| Apple M5 Pro | 3.1%, 3.8% | 6.1%, 6.9% |
| Linux, AMD EPYC 7763 | 3.6%, 4.6% | 6.7%, 7.7% |
| Linux, Intel Xeon Platinum 8573C | 4.1%, 5.5% | 7.2%, 8.6% |
| Linux, AMD EPYC 9V74 | 6.3%, 11.5% | 9.4%, 14.8% |

The estimates come from 40 runs per side of identical builds in a prototype. They
leave out the startup scenarios and `stream-to-promise`, and PR 547 later changed
the parse scenarios. The Linux rows are from a [calibration run][run-2]. The Mac
row was measured locally. For your machine, run `npm run bench:compare -- HEAD`
on a clean checkout, then add the wall time interval width to the threshold.

## Known limits

- **Startup is hard to judge at 2%.** In three comparisons of a commit with
  itself, all 12 wall and CPU time verdicts for `startup` and `cli-startup` were
  inconclusive ([results][results]). Use more `--rounds`.
- **A memory change can be about 2 MB off.** The same build with a planted leak
  used either about 78.5 MB or about 80.5 MB (`generate-urls`, measured locally).
  The cause is unknown. Be careful near the threshold.
- **`parse-xml` memory covers one process.** It's the larger of the parser and
  the process that feeds it, so growth in the smaller one doesn't show.
- **`test:memory` can miss faults.** A partial leak within the limits passes. So
  does a stream that ignores backpressure but waits more than about 100 ms
  between items ([PR 546](https://github.com/ekalinin/sitemap.js/pull/546)).
- **Platforms.** `bench:compare` has run on macOS and on hosted Linux with
  Node.js 24, but not on Windows. CI runs `test:memory` only on that Linux setup.

## Past issues

- [Slow `streamToPromise` (307)](https://github.com/ekalinin/sitemap.js/issues/307):
  no benchmark covered it at the time. The `stream-to-promise` scenario does now.
- [PR 537](https://github.com/ekalinin/sitemap.js/pull/537) upgraded `sax` after
  10.0.0, and `parse-xml` time fell by 87% ([calibration run][run-1]).

[faults]: https://github.com/derduher/sitemap.js/actions/runs/50526271408
[pr-549]: https://github.com/ekalinin/sitemap.js/pull/549
[results]: https://github.com/ekalinin/sitemap.js/pull/547#issuecomment-7873271334
[run-1]: https://github.com/derduher/sitemap.js/actions/runs/50515994179
[run-2]: https://github.com/derduher/sitemap.js/actions/runs/50521064940
