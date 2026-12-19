# Performance measurement

This page explains why sitemap.js measures performance the way it does, and
what the numbers can and can't tell you. For options and verdicts, see the
[benchmark instructions](../../bench/README.md).

| Question | Command |
|---|---|
| Did a change affect speed, memory, or output? | [`npm run bench:compare -- <ref>`](../../bench/README.md#check-whether-a-change-affects-speed-memory-or-output) |
| Do the streaming pipelines still use bounded memory? | [`npm run test:memory`](../../bench/README.md#check-that-streaming-uses-bounded-memory) |

All measurements are from 2026-12-19. The [PR 546 fault run][faults] and the
[PR 547 results][results] tested these commands. The [first][run-1] and
[second][run-2] calibration runs tested a prototype on GitHub-hosted Linux
runners. GitHub deletes their samples on 2027-03-19. "Measured locally" means on
an Apple M5 Pro, as in the PR 547 results, but with no public samples.

## Design choices

- **Compare two builds on one machine, and store no history.** The same code
  took from 1.9 to 3.3 seconds on four hosted runners (`generate-urls` with 1
  million URLs, [first run][run-1]). Stored results from those runners can't
  show a 5% slowdown.
- **Build both sides in sibling folders.** On macOS, the folder that holds a
  build can change its numbers. Copies of one build used 53.5 MB in one folder
  and 57.6 MB in another (`startup`, measured locally). The cause is unknown. In
  sibling folders, memory differed by at most 0.1% in [three runs][results]. To
  test a folder, copy `dist/`, `node_modules/`, and `package.json` into it, then
  run `hyperfine -N 'node bench/scenarios/startup.mjs --lib <folder>'`.
- **Swap which side goes first.** A change in machine load then affects both
  sides. The measured gain is small. Without a threshold, 3 of 130 CPU time
  comparisons of identical builds were false alarms, against 6 of 130 with
  blocks of five runs ([first run][run-1]).
- **Use a threshold, and say "inconclusive".** The prototype had no such
  verdict. It printed "no change" for a planted slowdown that it measured at
  +2.5%, with an interval from +1.8% to +3.3% ([first run][run-1]).
- **Hash the output.** Counting items missed 43 of 62 planted faults that
  changed the output, such as missing XML escaping. Comparing hashes caught all
  62 ([first run][run-1]).
- **Check backpressure directly.** With only the heap and Buffer limits, two of
  three pipelines that ignored backpressure passed ([first run][run-1]). With a
  stalled target, working streams stop within 1,472 items, and a stream that
  ignores backpressure accepts all 3,000 ([fault run][faults]).
- **Judge by wall time.** A planted slowdown raised wall time by 4.8% to 5.0%,
  but CPU time by only 2.9% to 3.2% (`generate-urls`, [results][results]).

## What `bench:compare` can detect

In three runs each, the command flagged planted slowdowns of about 5% in
`generate-urls` and `parse-xml`, and 4 MB of extra memory in `cli-startup`.
Three comparisons of a commit with itself gave no regressions or improvements
in 90 verdicts. Each took 92 seconds, including the builds ([results][results]).

The following table estimates the smallest wall time slowdown that 20 rounds flag
90% of the time, for the typical scenario and then the least sensitive one:

| Machine | Time without builds | 2% threshold | 5% threshold |
|---|--:|--:|--:|
| Apple M5 Pro | 1.4 min | 3.1%, 3.8% | 6.1%, 6.9% |
| Linux, AMD EPYC 7763 | 4.2 min | 3.6%, 4.6% | 6.7%, 7.7% |
| Linux, Intel Xeon Platinum 8573C | 3.7 min | 4.1%, 5.5% | 7.2%, 8.6% |
| Linux, AMD EPYC 9V74 | 3.5 min | 6.3%, 11.5% | 9.4%, 14.8% |

The estimates come from 40 prototype runs per side of identical builds, without
the startup scenarios. The prototype had no `stream-to-promise` scenario, and
PR 547 later changed the parse scenarios. The Linux rows are from the
[second run][run-2]. The Mac row was measured locally. For your own machine, run
`npm run bench:compare -- HEAD` on a clean checkout, then add the width of a
scenario's interval to the threshold.

## Known limits

- **Startup is hard to judge at 2%.** In three comparisons of a commit with
  itself, all 12 wall and CPU time verdicts for `startup` and `cli-startup` were
  inconclusive ([results][results]). Use more `--rounds`.
- **Memory readings differ between tools.** The medians of 10 runs were up to
  1.1 MB apart (measured locally), so be careful near the threshold. To compare,
  run `hyperfine -N 'node bench/scenarios/parse-index.mjs --size 200000'` and
  `/usr/bin/time -l node bench/scenarios/parse-index.mjs --size 200000`.
- **`parse-xml` memory covers one process.** It's the larger of the parser and
  the process that feeds it, so growth in the smaller one doesn't show.
- **`test:memory` can miss faults.** A partial leak within the limits passes. So
  does a stream that ignores backpressure but waits more than about 100 ms
  between items ([PR 546](https://github.com/ekalinin/sitemap.js/pull/546)).
- **Platforms.** CI runs `test:memory` only on Linux with Node.js 24.
  `bench:compare` hasn't been tested on Windows.

## Past issues

- [Slow `streamToPromise` (307)](https://github.com/ekalinin/sitemap.js/issues/307):
  no benchmark covered it. The `stream-to-promise` scenario does.
- [Out of memory (323)](https://github.com/ekalinin/sitemap.js/issues/323):
  `test:memory` fails when a pipeline that it covers keeps its items.
- [PR 537](https://github.com/ekalinin/sitemap.js/pull/537) upgraded `sax` after
  10.0.0. `parse-xml` takes 87% less time than in 10.0.0 ([first run][run-1]).

[faults]: https://github.com/derduher/sitemap.js/actions/runs/50526271408
[results]: https://github.com/ekalinin/sitemap.js/pull/547#issuecomment-7873271334
[run-1]: https://github.com/derduher/sitemap.js/actions/runs/50515994179
[run-2]: https://github.com/derduher/sitemap.js/actions/runs/50521064940
