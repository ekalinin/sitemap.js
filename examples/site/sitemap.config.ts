// Describes the sitemaps of a large site. A server, a build and the CLI all use this file:
//   npx sitemap serve           Look at it on this computer
//   npx sitemap build -o public Write it as files
//   node server.ts              Serve it from your own application
import { byId, defineSitemap } from 'sitemap/site';
import * as db from './db.ts';

export default defineSitemap({
  hostname: 'https://example.com',
  sitemaps: {
    pages: ['/', '/about'],
    // IDs that count up: 5,000 of them in each sitemap
    products: byId({
      groups: db.productGroups,
      entries: async ({ first, last }) =>
        (await db.products(first, last)).map(({ id, changed }) => ({
          url: `/product/${id}`,
          lastmod: changed,
        })),
    }),
    // No such IDs: the month when a post was published, because it never changes
    posts: {
      keys: db.postMonths,
      entries: async (month) =>
        (await db.postsFrom(month)).map(({ slug, changed }) => ({
          url: `/blog/${slug}`,
          lastmod: changed,
        })),
    },
  },
});
