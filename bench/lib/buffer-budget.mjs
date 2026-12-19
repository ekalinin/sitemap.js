// V8 allocates Buffers outside the heap that --max-old-space-size caps.
const MB = 1024 * 1024;
const BUDGET_MB = 32;

let peak = 0;
setInterval(() => {
  peak = Math.max(peak, process.memoryUsage().external);
}, 5).unref();

process.on('exit', () => {
  if (peak > BUDGET_MB * MB) {
    console.error(
      `Buffers took ${Math.round(peak / MB)} MB, over the ${BUDGET_MB} MB budget`
    );
    process.exitCode = 1;
  }
});
