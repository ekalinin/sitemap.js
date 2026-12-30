import { LIMITS } from '../constants.js';

/** Why a value can't be used, as the end of a sentence that starts with its name. */
export interface Problem {
  problem: string;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F]/;
const PATH = /^\.?\/(?![/\\])/;

/** The one rule for addresses. Returns the full URL. */
export function parseAddress(
  value: unknown,
  hostname?: string
): string | Problem {
  const refused = {
    problem:
      hostname === undefined
        ? 'must be a full URL, such as https://example.com/about'
        : 'must be a full URL, or a path that starts with /',
  };
  if (typeof value !== 'string') return refused;
  // new URL() deletes tabs and line breaks, which joins two columns into one address
  if (CONTROL.test(value)) {
    return { problem: 'has a tab, a line break or another control character' };
  }
  const isFull = LIMITS.URL_PROTOCOL_REGEX.test(value);
  if (!isFull && (hostname === undefined || !PATH.test(value))) return refused;
  const href = URL.parse(value, hostname)?.href;
  if (href === undefined) return refused;
  return href.length < LIMITS.MAX_URL_LENGTH
    ? href
    : { problem: `must be shorter than ${LIMITS.MAX_URL_LENGTH} characters` };
}

/** Checks the `hostname` option, and returns its origin. */
export function parseHostname(hostname: string): string {
  const url = URL.parse(hostname);
  if (
    !url ||
    !LIMITS.URL_PROTOCOL_REGEX.test(hostname) ||
    url.href !== `${url.origin}/`
  ) {
    const advice =
      url && url.pathname !== '/'
        ? '. Put the path in the url of each entry'
        : '';
    throw new TypeError(
      `hostname must look like https://example.com, and is "${hostname}"${advice}`
    );
  }
  return url.origin;
}
