import type { Part } from './types.js';

/** FNV-1a, and a last step that mixes the high bits into the low ones, which `%` uses. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  }
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  return (value ^ (value >>> 16)) >>> 0;
}

/** Picks by the name alone, so a new sitemap never moves another one to a different job. */
export function isInPart(part?: Part): (name: string) => boolean {
  if (part === undefined) return () => true;
  const [, job, jobs] = (/^(\d+)\/(\d+)$/.exec(part) ?? []).map(Number);
  if (!job || !jobs || job > jobs) {
    throw new TypeError(`part must look like 2/8, and is "${part}"`);
  }
  return (name) => hash(name) % jobs === job - 1;
}
