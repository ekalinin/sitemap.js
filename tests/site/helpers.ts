import type { Site } from 'sitemap/site';

export const hostname = 'https://example.com';

export async function get(
  site: Site,
  path: string,
  init?: RequestInit
): Promise<{ status: number; headers: Headers; text: string }> {
  const response = await site.fetch(new Request(hostname + path, init));
  return {
    status: response.status,
    headers: response.headers,
    text: await response.text(),
  };
}

export const locs = (xml: string): string[] =>
  [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(([, loc]) => loc);

export async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const list: T[] = [];
  for await (const item of items) list.push(item);
  return list;
}
