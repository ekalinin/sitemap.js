// Serves sitemaps without keeping any state, so any replica or Lambda instance
// can serve any sitemap. Each sitemap holds one fixed range of page
// ids, so a new page never moves the URLs of another sitemap.
//   node stateless-sitemap.mjs [ids per sitemap] [page id]...
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { renderSitemap, SitemapIndexStream, streamToPromise } from 'sitemap';

const hostname = 'https://example.com';

const SITEMAP_PATH = /^\/sitemap-(\d{1,9})\.xml$/;

// Lambda imports this file, and its process arguments are not ours
const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
const args = isMain ? process.argv.slice(2).map(Number) : [];

// A sitemap holds at most 50,000 URLs, so a range must not contain more
const idsPerSitemap = args[0] ?? 10_000;
const ids =
  args.length > 1
    ? args.slice(1)
    : Array.from({ length: 25_000 }, (_, i) => i + 1);

// Stands in for a database. A sitemap reads only the rows of its own range
const db = {
  // SELECT DISTINCT FLOOR(id / :idsPerSitemap) FROM pages ORDER BY 1
  rangesWithPages: async () => [
    ...new Set(ids.map((id) => Math.floor(id / idsPerSitemap))),
  ],
  // SELECT '/page-' || id FROM pages WHERE id >= :from AND id < :to ORDER BY id
  pathsWithIds: async (from, to) =>
    ids.filter((id) => id >= from && id < to).map((id) => `/page-${id}`),
};

export async function handler(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405 });
  }
  const { pathname } = new URL(request.url);
  let xml;
  if (pathname === '/sitemap.xml') {
    const ranges = await db.rangesWithPages();
    const urls = ranges.map((range) => `/sitemap-${range}.xml`);
    xml = await streamToPromise(
      Readable.from(urls).pipe(new SitemapIndexStream({ hostname }))
    );
  } else {
    const match = SITEMAP_PATH.exec(pathname);
    if (!match) {
      return new Response(null, { status: 404 });
    }
    const from = Number(match[1]) * idsPerSitemap;
    const entries = await db.pathsWithIds(from, from + idsPerSitemap);
    // An empty range would render an <urlset> without a <url>, which fails schema validation
    if (entries.length === 0) {
      return new Response(null, { status: 404 });
    }
    xml = await renderSitemap({ hostname, entries });
  }

  return new Response(request.method === 'HEAD' ? null : xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      // Put a CDN in front of the handler: every request renders its sitemap again
      'Cache-Control': 'public, max-age=3600',
    },
  });
}

// A Lambda function URL passes an event, not a Request. A buffered response is
// limited to 6 MB, which 45,000 entries with one image each can exceed
export const lambdaHandler = async (event) => {
  const response = await handler(
    new Request(`https://localhost${event.rawPath}`, {
      method: event.requestContext.http.method,
    })
  );

  return {
    statusCode: response.status,
    headers: Object.fromEntries(response.headers),
    body: await response.text(),
    isBase64Encoded: false,
  };
};

if (isMain) {
  const server = createServer((req, res) => {
    handler(new Request(`http://localhost${req.url}`, { method: req.method }))
      .then(async (response) => {
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(await response.text());
      })
      .catch((error) => {
        console.error(error);
        res.writeHead(500).end();
      });
  }).listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => {
    console.log(`listening on port ${server.address().port}`);
  });
}
