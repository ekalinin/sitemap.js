import {
  readSitemap,
  renderSitemap,
  type FormatOptions,
  type Issue,
  type ParsedUrl,
  type ReadOptions,
  type SitemapUrl,
  type Source,
  type Video,
} from 'sitemap/xml';

export const hostname = 'https://example.com';

export const video: Video = {
  thumbnail_loc: '/t.jpg',
  title: 'T',
  description: 'D',
  content_loc: '/v.mp4',
};

export const count = (text: string, part: string): number =>
  text.split(part).length - 1;

export async function render(
  entry: SitemapUrl,
  options: FormatOptions = {}
): Promise<{ xml: string; issues: Issue[]; heard: [string, string][] }> {
  const issues: Issue[] = [];
  const xml = await renderSitemap({
    hostname,
    entries: [entry],
    onIssue: (issue) => {
      issues.push(issue);
    },
    ...options,
  });
  return {
    xml,
    issues,
    heard: issues.map(({ effect, path }) => [effect, path]),
  };
}

export async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const list: T[] = [];
  for await (const item of items) list.push(item);
  return list;
}

/** Takes one, and leaves the loop. */
export async function first<T>(
  items: AsyncIterable<T>
): Promise<T | undefined> {
  for await (const item of items) return item;
  return undefined;
}

export async function join(chunks: AsyncIterable<string>): Promise<string> {
  let text = '';
  for await (const chunk of chunks) text += chunk;
  return text;
}

export const NAMESPACES = [
  'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
  'xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"',
  'xmlns:xhtml="http://www.w3.org/1999/xhtml"',
  'xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"',
  'xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"',
].join(' ');

export const sitemap = (content: string): string =>
  `<urlset ${NAMESPACES}>${content}</urlset>`;
export const page = (path: string, content = ''): string =>
  `<url><loc>${hostname}/${path}</loc>${content}</url>`;

/** Pieces of the text, to put a break in every place where one can go wrong. */
export const pieces = (text: string, length: number): string[] =>
  Array.from({ length: Math.ceil(text.length / length) }, (_, i) =>
    text.slice(i * length, (i + 1) * length)
  );

export async function read(
  source: Source,
  options: ReadOptions = {}
): Promise<{ pages: ParsedUrl[]; issues: Issue[]; heard: [string, string][] }> {
  const issues: Issue[] = [];
  const pages = await all(
    readSitemap(source, {
      onIssue: (issue) => {
        issues.push(issue);
      },
      ...options,
    })
  );
  return {
    pages,
    issues,
    heard: issues.map(({ effect, path }) => [effect, path]),
  };
}
