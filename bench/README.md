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

A full run takes about 1.5 minutes plus the build on an Apple M5 Pro. The exit
code is 0 whatever the verdicts, and 1 if a build or a scenario fails. Don't
compare numbers from different machines.

To add a scenario, add a script to `scenarios/` and an entry to `SCENARIOS` in
`compare.mjs`.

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
