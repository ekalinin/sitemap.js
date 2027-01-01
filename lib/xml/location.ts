import { parseAddress, parseHostname } from './address.js';
import { refuseOldOptions } from './old-options.js';
import type { SetOptions, Submission } from './types.js';

export interface Location {
  /** The folder of the sitemaps as a full URL that ends in a slash. */
  base: string;
  /** What to submit, for an index or a single sitemap with this name. */
  submissionOf: (name: string) => Submission;
}

/** The one rule for where a set of sitemaps is. */
export function locate(
  options: Pick<SetOptions, 'hostname' | 'sitemapBase'>
): Location {
  refuseOldOptions(options);
  const { hostname, sitemapBase = '/' } = options;
  const own = parseHostname(hostname);
  const base = parseAddress(sitemapBase, hostname);
  if (typeof base !== 'string') {
    throw new TypeError(`sitemapBase ${base.problem}`);
  }
  const url = new URL(base);
  if (url.search || url.hash) {
    throw new TypeError('sitemapBase must be a folder, without ? or #');
  }
  // Without the slash, new URL('sitemap.xml', '/maps') is /sitemap.xml
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  const needs =
    url.origin !== own
      ? 'robots.txt'
      : url.pathname === '/'
        ? 'nothing'
        : 'search-console';
  return {
    base: url.href,
    submissionOf: (name) => ({
      url: url.href + name,
      robotsTxt: `Sitemap: ${url.href}${name}`,
      needs,
    }),
  };
}
