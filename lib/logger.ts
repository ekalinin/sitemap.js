import type { ErrorHandler, Logger } from './types.js';
import { ErrorLevel } from './types.js';

export const defaultLogger: Logger = (level, ...message) =>
  console[level](...message);

const noopLogger: Logger = () => undefined;

export function loggingErrorHandler(logger: Logger): ErrorHandler {
  return (error, level) => {
    if (level === ErrorLevel.THROW) {
      throw error;
    } else if (level === ErrorLevel.WARN) {
      logger('warn', error.name, error.message);
    }
  };
}

export function resolveLogger(
  level: ErrorLevel,
  logger: Logger | false | undefined
): Logger {
  if (level === ErrorLevel.SILENT || logger === false) {
    return noopLogger;
  }
  return logger ?? defaultLogger;
}
