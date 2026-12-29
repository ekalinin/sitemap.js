import { filesFor, type FileOptions, type Files } from './target.js';
import type { Target } from './types.js';

/**
 * Rejects as soon as the signal says so. The work may wait for a source or an upload that never
 * answers, so it is left behind, and `onAbort` stops what it can.
 */
async function untilAborted<T>(
  signal: AbortSignal | undefined,
  work: () => Promise<T>,
  onAbort: () => void
): Promise<T> {
  signal?.throwIfAborted();
  let stop = (): void => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    stop = () => {
      reject(signal?.reason);
      onAbort();
    };
  });
  signal?.addEventListener('abort', stop, { once: true });
  try {
    return await Promise.race([work(), aborted]);
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

/** Collects the files that `work` adds, and puts them in place only if all of it succeeds. */
export async function writeFiles<T>(
  target: Target,
  options: FileOptions,
  work: (files: Files) => Promise<T>,
  onAbort: () => void = () => undefined
): Promise<{ files: string[]; result: T }> {
  const { signal } = options;
  signal?.throwIfAborted();
  const files = await filesFor(target, options);
  try {
    const result = await untilAborted(signal, () => work(files), onAbort);
    signal?.throwIfAborted();
    return { files: await files.finish(), result };
  } finally {
    await files.clean();
  }
}
