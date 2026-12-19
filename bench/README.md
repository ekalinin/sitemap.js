# Benchmarks

## Check that streaming uses bounded memory

```bash
npm run test:memory
```

The command uses the scripts in `scenarios/` to check three limits. Each limit
catches a fault that the others miss:

| Limit | Fails when a pipeline |
|---|---|
| 3,000 items accepted while the target is stalled | Ignores backpressure. Clean pipelines stop within about 1,500 items. The other limits miss this fault because their targets are fast, so nothing piles up |
| 64 MB of V8 heap | Keeps the items it handles |
| 32 MB of Buffers | Keeps Buffers, such as raw parser input, which V8 stores outside its heap |

The scenarios also check their own output counts, so a pipeline can't pass by
dropping items.

To check another build, pass its package directory. It needs a `dist/` folder
and its dependencies installed:

```bash
npm run test:memory -- --lib ../other-checkout
```
