import { refuseOldOptions } from './old-options.js';
import type { Issue, SharedOptions } from './types.js';

const describe = ({ line, url, path, message }: Issue): string =>
  `${line === undefined ? '' : `line ${line}: `}${url ?? '(no url)'}: ${path} ${message}`;

/** `onIssue` only hears about a problem. `skipInvalid` decides whether to go on. */
export function reporter(
  options: Pick<SharedOptions, 'onIssue' | 'skipInvalid'>
): (issue: Issue) => void {
  refuseOldOptions(options);
  const { onIssue, skipInvalid = false } = options;
  return (issue) => {
    const stops = issue.effect === 'entry-dropped' && !skipInvalid;
    if (onIssue) onIssue(issue);
    else if (!stops) console.warn(describe(issue));
    if (stops) throw new TypeError(describe(issue));
  };
}
