import type { Issue } from '../xml/types.js';
import { at, say, type Place } from './output.js';

const PATH = /^\.?\//;

/** One line about a problem, without its place. `needsHostname` if `--hostname` would allow paths here. */
export function describe(
  { url, path, message, effect }: Issue,
  needsHostname = false
): string {
  if (effect === 'entry-dropped' && path === 'url') {
    const hint =
      needsHostname && PATH.test(url ?? '')
        ? '. Add --hostname to allow paths'
        : '';
    return `${url === undefined ? 'The URL' : JSON.stringify(url)} ${message}${hint}`;
  }
  return `${url === undefined ? '' : `${url}: `}${path} ${message}`;
}

/** Notes what the output lacks, though the page is in it. */
export function noteDropped(place: Place, issue: Issue): void {
  say(`note: ${at(place)}: ${describe(issue)}, so it is left out`);
}

/** Notes what is valid but not supported, once for each kind, because every page may have it. */
export function noteOnce(): (place: Place, issue: Issue) => void {
  const told = new Set<string>();
  return (place, issue) => {
    const path = issue.path.replace(/\[\d+\]/g, '');
    if (told.has(path)) return;
    told.add(path);
    say(
      `note: ${path} ${issue.message}, so it is left out. The first one is at ${at(place)}`
    );
  };
}
