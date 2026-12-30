/** Registered, so that another copy of this package has the same mark. */
const MARK = Symbol.for('sitemap.usage-error');

/** An error about how a function was called, and not about the data. The CLI tells them apart. */
export function usageError(message: string): TypeError {
  return Object.defineProperty(new TypeError(message), MARK, { value: true });
}

export const isUsageError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && MARK in error;
