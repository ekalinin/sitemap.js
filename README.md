# sitemap ![MIT License](https://img.shields.io/npm/l/sitemap)[![Build Status](https://github.com/ekalinin/sitemap.js/workflows/Node%20CI/badge.svg)](https://github.com/ekalinin/sitemap.js/actions)![Monthly Downloads](https://img.shields.io/npm/dm/sitemap)

Write, serve and read [sitemaps](https://www.sitemaps.org/), in code or on the command line. It splits long lists, writes the index, and checks your data for what search engines reject.

```sh
npm install sitemap
```

You need Node.js 24 or later. The code on this page uses ES modules, and `npm init` marks a project as CommonJS. To change that, run `npm pkg set type=module`, or end the name of each file in `.mjs`.

If you come from v10, everything that you import from `sitemap` still works. The [migration guide](docs/migrating.md) says what replaces it.

## Pick an entry point

What makes your sitemap change?

| Your answer | Import | Start with |
| --- | --- | --- |
| **A job runs.** It has a list, and writes files to a folder or to storage | `sitemap/files` | [`writeSitemap`](#write-files) |
| **Somebody asks for it.** Your server or serverless host answers from a database | `sitemap/site` | [`defineSitemap`](#answer-requests) |
| **I have XML, or want some.** I read, filter or make one sitemap myself | `sitemap/xml` | [`readSitemap`, `renderSitemap`](#read-and-make-xml) |
| **One page changes,** in a set that is too large to write again | `sitemap/live` | Planned for v11.1. Until then, use `sitemap/site`, which reads only the pages that a request needs |

To work without code, use the [command line](#use-the-command-line). To learn by building something, follow the [tutorial](docs/tutorial.md).

## Write files

```js
import { writeSitemap } from 'sitemap/files';

async function* products() {
  // Your database, oldest pages first
  for (let id = 1; id <= 100_000; id++) yield { url: `/product/${id}` };
}

const { count, robotsTxt } = await writeSitemap({
  hostname: 'https://example.com',
  entries: products,
  dir: './public',
});

console.log(`${count} pages. Add to your robots.txt: ${robotsTxt}`);
```

The address to submit is always `/sitemap.xml`. Past 45,000 pages or 50 MB, it is an index of `sitemap-0.xml`, `sitemap-1.xml` and so on. The function reads pages as it writes, so memory use stays flat. If something fails, your last files stay as they were.

To send the files to storage such as S3, pass `write` in place of `dir`. See the [storage example](examples/upload-to-storage.js).

## Answer requests

Describe the site in `sitemap.config.ts`:

```ts
import { defineSitemap } from 'sitemap/site';

export default defineSitemap({
  hostname: 'https://example.com',
  sitemaps: {
    pages: ['/', '/about'],
    // Runs at each request for this sitemap
    blog: async () => [{ url: '/blog/hello', lastmod: '2026-12-01' }],
  },
});
```

Then use it where your site runs:

| Where | How |
| --- | --- |
| This computer | `npx sitemap serve` |
| Files | `npx sitemap build -o public` |
| Express | `app.use(nodeHandler(site))`, with `nodeHandler` from `sitemap/site` |
| Next.js | `export const GET = site.fetch` |
| Workers, Bun, Deno | `export default site` |

In a project that stays CommonJS, name the file `sitemap.config.mts` and pass `--config sitemap.config.mts`. TypeScript files that it imports need names that end in `.mts` too.

For a large site, [split it](api.md#definesitemap) by ID or by month, so that each request reads a small part of your database. See the [example site](examples/site). If your server runs as one process and has one short list, [`serveSitemap`](api.md#servesitemap) needs less code, but it does not fit [several replicas or AWS Lambda](api.md#one-process-only).

## Read and make XML

```js
import { createReadStream } from 'node:fs';
import { readSitemap, renderSitemap } from 'sitemap/xml';

const xml = await renderSitemap({
  hostname: 'https://example.com',
  entries: ['/', { url: '/gallery', img: ['/images/one.jpg'] }],
});
console.log(xml);

for await (const { url, lastmod } of readSitemap(
  createReadStream('sitemap.xml')
)) {
  console.log(url, lastmod);
}
```

These functions also run on Workers, Bun and Deno. Pages can have [images, videos, news and languages](api.md#entries).

## Use the command line

```sh
# A list of URLs, one per line, as a sitemap
npx sitemap write urls.txt -o sitemap.xml

# A long list as sitemaps and an index
npx sitemap split urls.txt -H https://example.com -o public

# Add a page, look for problems, and see what changed
echo https://example.com/new | npx sitemap write sitemap.xml - -o new.xml
npx sitemap check new.xml
npx sitemap diff sitemap.xml new.xml
```

For all commands, run `npx sitemap --help`.

## Learn more

- [Tutorial](docs/tutorial.md): a sitemap for a bookshop, from an empty folder to a server
- [API](api.md): every function, option and field
- [Examples](examples/README.md)
- [Migration guide](docs/migrating.md) and [API of v10](docs/api-v10.md)
- [Changelog](CHANGELOG.md)

The package has only ES modules. `require('sitemap/xml')` also works, because Node.js 24 can load ES modules that way.

## Maintainers

- [@ekalinin](https://github.com/ekalinin)
- [@derduher](https://github.com/derduher)

## License

See [LICENSE](https://github.com/ekalinin/sitemap.js/blob/master/LICENSE) file.
