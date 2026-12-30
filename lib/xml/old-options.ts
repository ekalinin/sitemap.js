import { usageError } from './usage-error.js';

/** What replaces each option of v10. Without this, `sitemapHostname` would be ignored, and the index would be wrong. */
const REPLACEMENTS: Readonly<Record<string, string>> = {
  level: 'Use onIssue, and throw in it to be stricter',
  logger:
    'Use onIssue. For failed refreshes in serveSitemap(), use onRefreshError',
  errorHandler: 'Use skipInvalid to go on, or throw in onIssue to be stricter',
  publicBasePath: 'Use sitemapBase, which is a path or a full URL',
  sitemapHostname: 'Use sitemapBase, which is a path or a full URL',
  lastmodDateOnly:
    'Delete it. For a date without a time, pass one, such as 2026-12-01',
  xmlns: 'Delete it. A sitemap declares the namespaces that its pages use',
};

/** With `owner`, the replacements belong to that function and not to the one that was called. */
export function refuseOldOptions(options: object, owner?: string): void {
  for (const [option, value] of Object.entries(options)) {
    if (value !== undefined && Object.hasOwn(REPLACEMENTS, option)) {
      throw usageError(
        `${option} is an option of v10. ${REPLACEMENTS[option]}${owner ? `. The options of a site go in ${owner}` : ''}`
      );
    }
  }
}
