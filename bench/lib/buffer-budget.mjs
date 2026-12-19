// V8 allocates Buffers outside the heap that --max-old-space-size caps. Only a
// garbage collection frees them, so usage peaks right before one, or at exit.
import { GCProfiler } from 'node:v8';

const MB = 1024 * 1024;
const BUDGET_MB = 32;

const profiler = new GCProfiler();
profiler.start();

process.on('exit', () => {
  const peak = Math.max(
    process.memoryUsage().external,
    ...profiler
      .stop()
      .statistics.map((gc) => gc.beforeGC.heapStatistics.externalMemory)
  );
  if (peak > BUDGET_MB * MB) {
    console.error(
      `Buffers took ${Math.round(peak / MB)} MB, over the ${BUDGET_MB} MB budget`
    );
    process.exitCode = 1;
  }
});
