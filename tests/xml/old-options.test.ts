import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  serveSitemap,
  writeSite,
  writeSiteIndex,
  writeSitemap,
} from '../../dist/lib/files/index.js';
import { byId, defineSitemap } from '../../dist/lib/site/index.js';
import {
  formatIndex,
  formatSitemap,
  readIndex,
  readLines,
  readSet,
  readSitemap,
  renderSitemap,
} from '../../dist/lib/xml/index.js';

const collect = (chunks: AsyncIterable<unknown>): Promise<unknown[]> =>
  Readable.from(chunks).toArray();
const hostname = 'https://example.com';
const xml =
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc></url></urlset>';
const REPLACEMENTS = {
  level: /onIssue/,
  logger: /onIssue/,
  errorHandler: /skipInvalid/,
  publicBasePath: /sitemapBase/,
  sitemapHostname: /sitemapBase/,
  lastmodDateOnly: /without a time/,
  xmlns: /Delete it/,
};

const site = defineSitemap({ hostname, sitemaps: { pages: ['/'] } });
const write = (): never => assert.fail('It wrote a file');

/** Plain JavaScript gets no type errors, so TypeScript must not see these options. */
type Call = (options: object) => unknown;
const calls: Record<string, Call> = {
  renderSitemap: (options) =>
    renderSitemap({ hostname, entries: ['/'], ...options }),
  formatSitemap: (options) =>
    collect(formatSitemap(['/'], { hostname, ...options })),
  formatIndex: (options) =>
    collect(formatIndex(['/a.xml'], { hostname, ...options })),
  readSitemap: (options) => collect(readSitemap(xml, options)),
  readIndex: (options) =>
    collect(readIndex(xml.replaceAll('urlset', 'sitemapindex'), options)),
  readSet: (options) =>
    collect(readSet(`${hostname}/a.xml`, () => xml, options)),
  readLines: (options) => collect(readLines('/a', options)),
  writeSitemap: (options) =>
    writeSitemap({
      hostname,
      entries: ['/'],
      write,
      ...options,
    }),
  serveSitemap: (options) =>
    serveSitemap({ hostname, entries: ['/'], ...options }),
  defineSitemap: (options) =>
    defineSitemap({ hostname, sitemaps: { pages: ['/'] }, ...options }),
  byId: (options) => byId({ groups: () => [], entries: () => [], ...options }),
  writeSite: (options) => writeSite(site, { write, ...options }),
  writeSiteIndex: (options) =>
    writeSiteIndex(site, { write, files: ['sitemap-pages.xml'], ...options }),
};

describe('v10 options', () => {
  for (const [name, call] of Object.entries(calls)) {
    it(`${name} refuses them and names the replacement`, async () => {
      for (const [option, replacement] of Object.entries(REPLACEMENTS)) {
        await assert.rejects(
          async () => call({ [option]: 'x' }),
          (error) => {
            assert.ok(error instanceof TypeError, String(error));
            assert.ok(error.message.startsWith(`${option} `), error.message);
            assert.match(error.message, replacement);
            return true;
          }
        );
      }
    });
  }

  it('names the function that takes the options of a site', async () => {
    await assert.rejects(async () => calls.writeSite({ level: 'x' }), {
      message: /defineSitemap\(\)/,
    });
  });

  it('may be there without a value', async () => {
    const { level } = {} as { level?: string };
    await calls.renderSitemap({ level });
  });
});
