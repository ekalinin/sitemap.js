import {
  renderSitemap,
  type FormatOptions,
  type Issue,
  type SitemapUrl,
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

export async function join(chunks: AsyncIterable<string>): Promise<string> {
  let text = '';
  for await (const chunk of chunks) text += chunk;
  return text;
}
