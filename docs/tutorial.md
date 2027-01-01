# Tutorial: a sitemap for a bookshop

In this tutorial, you describe a bookshop's sitemap in one file. Then you serve it, change the shop's data, write the sitemap to a folder, and add it to a Node.js server.

You need Node.js 24 or later and `curl`.

## 1. Create the project

Create a folder, and install the package in it:

```sh
mkdir bookshop
cd bookshop
npm init -y
npm pkg set type=module
npm install sitemap
```

`npm init` marks the project as CommonJS, and the config is an ES module. The fourth line changes that. Stay in this folder for the rest of the tutorial.

## 2. Describe your fixed pages

Create `sitemap.config.ts`:

```ts file=sitemap.config.ts
import { defineSitemap } from 'sitemap/site';

export default defineSitemap({
  hostname: 'https://books.example',
  sitemaps: {
    pages: ['/', '/about'],
  },
});
```

Start the server:

```bash server
npx sitemap serve
```

```text
http://localhost:3000/sitemap.xml
```

Leave it running. In a second terminal, go to the same folder and request the sitemap:

```bash
curl -s localhost:3000/sitemap.xml | npx sitemap read
```

`/sitemap.xml` is an index. It lists one sitemap for each name in your config:

```text
{"sitemap":"https://books.example/sitemap-pages.xml"}
```

Request that sitemap:

```bash
curl -s localhost:3000/sitemap-pages.xml | npx sitemap read
```

```text
{"url":"https://books.example/"}
{"url":"https://books.example/about"}
```

## 3. Add the books

Your shop's data is in a file here. In a real shop, it is in a database. Create `books.json`:

```json file=books.json
[
  { "slug": "dune", "added": "2026-11-03", "updated": "2026-11-03" },
  { "slug": "emma", "added": "2026-11-20", "updated": "2026-12-05" },
  { "slug": "ulysses", "added": "2026-12-01", "updated": "2026-12-01" }
]
```

A shop can have more books than one sitemap holds, so give each month its own sitemap. Replace `sitemap.config.ts` with this version:

```ts file=sitemap.config.ts
import { readFile } from 'node:fs/promises';
import { defineSitemap } from 'sitemap/site';

interface Book { slug: string; added: string; updated: string }

const allBooks = async (): Promise<Book[]> => JSON.parse(await readFile('books.json', 'utf8'));
const monthOf = (book: Book) => book.added.slice(0, 7);

export default defineSitemap({
  hostname: 'https://books.example',
  sitemaps: {
    pages: ['/', '/about'],
    books: {
      // Which sitemaps exist, and when each one last changed
      keys: async () =>
        [...Map.groupBy(await allBooks(), monthOf)].map(([month, books]) => ({
          key: month,
          lastmod: books.map((book) => book.updated).sort().at(-1),
        })),
      // The pages in one of them
      entries: async (month) =>
        (await allBooks())
          .filter((book) => monthOf(book) === month)
          .map((book) => ({ url: `/books/${book.slug}`, lastmod: book.updated })),
    },
  },
});
```

The key is the month when you added the book, because that month never changes. If you used `updated`, every edit would move the book to another sitemap.

If your pages have numeric IDs, `byId()` does this grouping for you. See [the example site](../examples/site/sitemap.config.ts).

In the first terminal, press Ctrl+C, and start the server again:

```bash server
npx sitemap serve
```

In the second terminal, request the index:

```bash
curl -s localhost:3000/sitemap.xml | npx sitemap read
```

You now have three sitemaps, and each month has a date:

```text
{"sitemap":"https://books.example/sitemap-pages.xml"}
{"sitemap":"https://books.example/sitemap-books.2026-11.xml","lastmod":"2026-12-05"}
{"sitemap":"https://books.example/sitemap-books.2026-12.xml","lastmod":"2026-12-01"}
```

Request November:

```bash
curl -s localhost:3000/sitemap-books.2026-11.xml | npx sitemap read
```

```text
{"url":"https://books.example/books/dune","lastmod":"2026-11-03"}
{"url":"https://books.example/books/emma","lastmod":"2026-12-05"}
```

Request a month without books:

```bash
curl -s -o /dev/null -w '%{http_code}\n' localhost:3000/sitemap-books.1999-01.xml
```

```text
404
```

## 4. Add a book

Leave the server running. Replace `books.json` with this version, which adds a book in December:

```json file=books.json
[
  { "slug": "dune", "added": "2026-11-03", "updated": "2026-11-03" },
  { "slug": "emma", "added": "2026-11-20", "updated": "2026-12-05" },
  { "slug": "ulysses", "added": "2026-12-01", "updated": "2026-12-01" },
  { "slug": "walden", "added": "2026-12-27", "updated": "2026-12-27" }
]
```

Request December:

```bash
curl -s localhost:3000/sitemap-books.2026-12.xml | npx sitemap read
```

The new book is there, and you didn't restart anything:

```text
{"url":"https://books.example/books/ulysses","lastmod":"2026-12-01"}
{"url":"https://books.example/books/walden","lastmod":"2026-12-27"}
```

## 5. Write the same sitemap to a folder

If your site is static, you want files. Use the same config:

```bash
npx sitemap build -o public
```

```text
public/sitemap-pages.xml
public/sitemap-books.2026-11.xml
public/sitemap-books.2026-12.xml
public/sitemap.xml
```

These files have the same content that the server sends. Compare one of them:

```bash
curl -s localhost:3000/sitemap-books.2026-12.xml | cmp - public/sitemap-books.2026-12.xml && echo same
```

```text
same
```

## 6. Add it to your own server

In the first terminal, press Ctrl+C. Create `server.ts`:

```ts file=server.ts
import { createServer } from 'node:http';
import { nodeHandler } from 'sitemap/site';
import site from './sitemap.config.ts';

const sitemap = nodeHandler(site);

createServer((req, res) => {
  sitemap(req, res, () => res.end('Welcome to the bookshop\n'));
}).listen(3000, () => console.log('Open http://localhost:3000/'));
```

Start it in the first terminal:

```bash server
node server.ts
```

```text
Open http://localhost:3000/
```

In the second terminal, request your home page and a sitemap:

```bash
curl -s localhost:3000/
curl -s localhost:3000/sitemap-pages.xml | npx sitemap read
```

Your server answers the first request, and the sitemap answers the second:

```text
Welcome to the bookshop
{"url":"https://books.example/"}
{"url":"https://books.example/about"}
```

In Express, use `app.use(nodeHandler(site))`. In a framework that uses `Request`, such as Next.js, export `site.fetch` as `GET`.

## 7. See what happens to a bad page

Mistakes in your data shouldn't reach a search engine. Change the fixed pages in `sitemap.config.ts` to include an address that isn't a web page:

```bash
sed -i.bak "s|'/about'|'/about', 'mailto:hello@books.example'|" sitemap.config.ts
```

Build again:

```bash
npx sitemap build -o public
```

The build stops and names the page:

```text
sitemap: mailto:hello@books.example: url must be a full URL, or a path that starts with /
```

The files from your last build are unchanged:

```bash
npx sitemap read public/sitemap-pages.xml
```

```text
{"url":"https://books.example/"}
{"url":"https://books.example/about"}
```

## What you built

You have one file that describes the sitemap. The server, the build and your own application all use it.

- To see every option, read the [API](../api.md).
- To upload to object storage, read [the storage example](../examples/upload-to-storage.js).
- To move an existing project, read [the migration guide](migrating.md).
