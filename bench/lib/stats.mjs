import { mulberry32 } from './prng.mjs';

const RESAMPLES = 10_000;

export function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function changeInMedian(base, head) {
  const rand = mulberry32(1);
  const resample = (values) =>
    median(values.map(() => values[Math.floor(rand() * values.length)]));
  const percent = (b, h) => (h / b - 1) * 100;
  const changes = Array.from({ length: RESAMPLES }, () =>
    percent(resample(base), resample(head))
  ).sort((a, b) => a - b);
  return {
    changePct: percent(median(base), median(head)),
    lowPct: changes[Math.floor(RESAMPLES * 0.025)],
    highPct: changes[Math.floor(RESAMPLES * 0.975)],
  };
}

export function verdictFor({ lowPct, highPct }, thresholdPct) {
  if (lowPct > thresholdPct) return 'regression';
  if (highPct < -thresholdPct) return 'improvement';
  if (lowPct >= -thresholdPct && highPct <= thresholdPct) return 'no change';
  return 'inconclusive';
}
