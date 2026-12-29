# Benchmarks

## Check whether a change affects speed, memory, or output

Install [hyperfine](https://github.com/sharkdp/hyperfine#installation) 2.0.0 or
later, close other busy programs, then run:

```bash
npm run bench:compare -- <ref>
```

The command compares your working tree, including uncommitted and untracked
files, with `<ref>`. Without a ref, it uses the commit where your branch left
`origin/master`. It builds both sides into sibling folders, then runs the
scripts in `scenarios/` against each:

1. It hashes each scenario's complete output once per side and reports which
   ones differ.
2. It times one fresh process at a time for 20 rounds, and swaps which side
   goes first each round. For `cli-startup`, that process is the CLI itself.

Each verdict comes from the 95% bootstrap interval for the change in the
median:

| Verdict | The interval is |
|---|---|
| regression | Above +2% |
| improvement | Below -2% |
| no change | Between -2% and +2% |
| inconclusive | Across a limit. Run more rounds to narrow it |

Judge a change by its wall time first. CPU time and peak memory help explain
it.

| Option | Default | Effect |
|---|---|---|
| `--rounds` | 20 | Runs per side. More rounds detect smaller changes |
| `--threshold` | 2 | The limit for the verdicts, in percent |
| `--only` | All | Comma-separated scenarios to run |
| `--json` | None | File for the results, with every sample |

A full run takes about 2 minutes, including the build, on an Apple M5 Pro. The
exit code is 0 whatever the verdicts, and 1 if a build or a scenario fails. Don't
compare numbers from different machines.

To add a scenario, add a script to `scenarios/` and an entry to `SCENARIOS` in
`compare.mjs`.

## Check whether `sitemap/xml` is as good as v10

```bash
npm run build
node bench/against-v10.mjs
```

`bench:compare` compares two commits, so it can't compare two functions in one
build. This command runs the v10 function and the new one on the same data, in
turns, each in a new process. It exits with 1 if the new one is more than 10%
slower or has a peak memory that is more than 10% higher, by the median of 10
rounds. Each process also counts the entries that it wrote or read, so a
function can't pass by doing less. The `write-set` jobs write 1,000,000 pages to
a temporary folder with both `writeSitemap()` functions.

| Option | Default | Effect |
|---|---|---|
| `--only` | All | Comma-separated jobs: `write-urls`, `write-rich`, `read-urls`, `read-corpus`, `read-index`, `write-set`, `write-set-gzip`, `serve` |
| `--rounds` | 10 | Runs per side |
| `--selftest` | Off | Checks that v10 passes against itself, and that v10 with a planted delay or 64 MB of extra memory fails |

A run takes about a minute on an Apple M5 Pro. The memory includes the code that
each side loads. Run it on compiled code only: when Node.js runs TypeScript, its
compiler alone adds about 30 MB.

## Read the pull request report

GitHub Actions runs `bench:compare` on each pull request that changes the
library, its dependencies, its build settings, the benchmarks or the data they
read, or the shared GitHub actions. To read the report, open the **Benchmark**
check and select **Summary**.

The job compares the base branch with the result of merging the pull request,
on one runner, with 20 rounds and a 5% threshold. It only reports: a regression
leaves the job green. A red job means that the comparison didn't finish, for
example because a build or a scenario failed.

Hosted runners are noisy:

- They can report a change under about 7% to 15% as "inconclusive", and one
  under 5% as "no change". To look for a smaller change, run `bench:compare` on
  your own machine.
- Before you act on a regression or an improvement, reproduce it on your own
  machine.

## Check that streaming uses bounded memory

```bash
npm run test:memory
```

The command uses the scripts in `scenarios/` to check three limits. Each limit
catches a fault that the others miss:

| Limit | Fails when a pipeline |
|---|---|
| 3,000 items accepted while the target is stalled | Ignores backpressure. Clean pipelines stop within about 1,500 items. The other limits miss this fault because their targets are fast, so nothing piles up |
| 64 MB for the old generation of the V8 heap | Keeps the items it handles. V8 moves objects there once they survive a few garbage collections |
| 32 MB of Buffers | Keeps Buffers, such as raw parser input, which V8 stores outside its heap |

The scenarios also check their own output counts, so a pipeline can't pass by
dropping items.

To check another build, pass its package directory. It needs a `dist/` folder
and its dependencies installed:

```bash
npm run test:memory -- --lib ../other-checkout
```

## Check that these commands still catch problems

```bash
npm run bench:selftest
```

Run it after you change a script in `bench/`. The command copies your working
tree to `bench/.selftest/`, plants one known fault at a time in the copy, and
runs `bench:compare` or `test:memory` on it. It needs hyperfine too.

| Planted change | Expected result |
|---|---|
| None | No regression or improvement, same output |
| `SitemapStream` parses each URL two more times | Wall time regression in `generate-urls` |
| The same change, in the base instead | Wall time improvement in `generate-urls` |
| `SitemapStream` writes `&` instead of `&amp;` | The output differs, although the item counts match |
| One of the three streams keeps its items or ignores backpressure, or the parser keeps its input Buffers | Exactly the checks meant to catch that fault fail, and `test:memory` exits with 1 |

Each case prints one line with the expected and the actual result. The exit
code is 1 if any of them differ.

The planted slowdown is large on purpose, to leave a wide margin: about 25% on
an Apple M5 Pro and 20% on hosted Linux runners. It repeats work that the
library already does, so it scales with the machine.

A run takes about 1.3 minutes on an Apple M5 Pro, and 2.5 to 4 minutes on a
hosted Linux runner.

The faults are text replacements in `lib/`. If one no longer applies because
`lib/` changed, the command stops and names it. Update `CASES` in
`selftest.mjs` to match.
