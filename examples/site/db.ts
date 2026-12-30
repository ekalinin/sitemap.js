// Stands in for your database. Each function names the query that it replaces
import type { IdGroup, SitemapKey } from 'sitemap/site';

interface Product {
  id: number;
  changed: string;
}
interface Post {
  slug: string;
  published: string;
  changed: string;
}

const productTable: Product[] = Array.from({ length: 12_000 }, (_, i) => ({
  id: i + 1,
  changed: '2026-12-01',
}));
const postTable: Post[] = [
  { slug: 'hello', published: '2026-11-03', changed: '2026-12-05' },
  { slug: 'winter', published: '2026-12-01', changed: '2026-12-01' },
];

const newest = (rows: { changed: string }[]): string =>
  rows.reduce((max, { changed }) => (changed > max ? changed : max), '');

/** SELECT id / $1 AS n, max(changed) AS lastmod FROM product GROUP BY 1 */
export const productGroups = async (size: number): Promise<IdGroup[]> =>
  [...Map.groupBy(productTable, ({ id }) => Math.floor(id / size))].map(
    ([n, rows]) => ({ n, lastmod: newest(rows) })
  );

/** SELECT id, changed FROM product WHERE id BETWEEN $1 AND $2 */
export const products = async (
  first: number,
  last: number
): Promise<Product[]> =>
  productTable.filter(({ id }) => id >= first && id <= last);

/** SELECT to_char(published, 'YYYY-MM') AS key, max(changed) AS lastmod FROM post GROUP BY 1 */
export const postMonths = async (): Promise<SitemapKey[]> =>
  [...Map.groupBy(postTable, ({ published }) => published.slice(0, 7))].map(
    ([key, rows]) => ({ key, lastmod: newest(rows) })
  );

/**
 * SELECT slug, changed FROM post WHERE published >= $1 AND published < $1 + interval '1 month'
 *
 * The month comes from a URL. Check that it is one, and pass it as a parameter.
 */
export const postsFrom = async (month: string): Promise<Post[]> =>
  postTable.filter(({ published }) => published.startsWith(`${month}-`));
