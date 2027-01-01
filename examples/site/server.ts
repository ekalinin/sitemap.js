// Serves the site's own pages and its sitemaps
//   node server.ts
import { createServer } from 'node:http';
import { nodeHandler } from 'sitemap/site';
import site from './sitemap.config.ts';

const sitemap = nodeHandler(site);

const server = createServer((req, res) => {
  // Without a sitemap at this address, it calls the function. In Express, write app.use(nodeHandler(site))
  void sitemap(req, res, () => res.end('Welcome\n'));
});
server.listen(Number(process.env.PORT ?? 3000), () => {
  const address = server.address();
  if (typeof address === 'object' && address) {
    console.log(`http://localhost:${address.port}/sitemap.xml`);
  }
});

// Workers, Bun, Deno and Next.js need no server. They take the site's own function:
//   export default site;            Workers, Bun and Deno
//   export const GET = site.fetch;  A route in Next.js
