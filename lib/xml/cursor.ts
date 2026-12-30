import { stoppable } from './source.js';

type Items<T> = Iterable<T> | AsyncIterable<T>;
/** A list, or a function that gets one. */
export type List<T> = Items<T> | (() => Items<T> | Promise<Items<T>>);

export const isList = (value: unknown): value is Items<unknown> =>
  typeof value === 'object' &&
  value !== null &&
  (Symbol.asyncIterator in value || Symbol.iterator in value);

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { then?: unknown }).then === 'function';

type Result<T> = IteratorResult<T, unknown>;

/**
 * Reads a list as `for await` does, but one item at a time, and it can stop a list that never answers.
 * Call `open()` first. A promise for each item would cost more time than writing it, so `next()` gives one
 * only if the list does. Pass each result to `isEnd()`.
 */
export class Cursor<T> {
  private iterator?: Iterator<T> | AsyncIterator<T>;
  private isAsync = false;
  private isOver = false;
  private isStopped = false;
  private stopSource = (): void => undefined;

  constructor(private readonly list: List<T>) {
    if (typeof list === 'string') {
      throw new TypeError(
        'Pass a list of addresses, not a string. For a file of URLs, use readLines()'
      );
    }
  }

  async open(): Promise<void> {
    const { list } = this;
    const given: unknown = typeof list === 'function' ? list() : list;
    // Some query objects are lists and also promises for every row at once
    const items = isList(given) ? given : await given;
    if (!isList(items)) {
      throw new TypeError('The entries must be a list, such as an array');
    }
    const { items: source, stop } = stoppable(items as Items<T>);
    this.stopSource = stop;
    this.isAsync = Symbol.asyncIterator in source;
    this.iterator =
      Symbol.asyncIterator in source
        ? source[Symbol.asyncIterator]()
        : source[Symbol.iterator]();
  }

  next(): Result<T> | Promise<Result<T>> {
    const { iterator } = this;
    if (!iterator) throw new Error('The list is not open');
    this.isOver = true; // Unless it answers
    const asked = iterator.next();
    this.isOver = false;
    // Only now, because a generator that isn't running yet would skip its cleanup
    if (this.isStopped) this.stop();
    if (this.isAsync) return Promise.resolve(asked);
    const result = asked as Result<T>;
    // As for await does with a list of promises
    return !result.done && isThenable(result.value)
      ? Promise.resolve(result.value).then((value) => ({ value: value as T }))
      : result;
  }

  isEnd(result: Result<T>): result is IteratorReturnResult<unknown> {
    if (result.done) this.isOver = true;
    return result.done === true;
  }

  async close(): Promise<void> {
    if (this.isOver) return;
    this.isOver = true;
    await this.iterator?.return?.();
  }

  stop(): void {
    this.isStopped = true;
    if (!this.iterator) return;
    this.stopSource();
    // Not awaited, because it waits for the pending read
    this.close().catch(() => undefined);
  }
}
