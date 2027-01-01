# Examples

Each example runs with Node.js 24 or later. Copy one into your project, install the package, and change the data:

```sh
npm pkg set type=module
npm install sitemap
```

The first command is there because the examples are ES modules, and `npm init` marks a project as CommonJS. If your project must stay CommonJS, skip it and rename what you copy:

- End the name of a `.js` example in `.mjs`.
- For [site](site), end all three names in `.mts`, change the names in the two `import` lines, and pass `--config sitemap.config.mts` to the CLI.

| Example | What it shows |
| --- | --- |
| [render-to-string.js](render-to-string.js) | A short list as a string, with images, a video, news and languages |
| [write-files.js](write-files.js) | A long list from a text file as sitemaps and an index in a folder |
| [upload-to-storage.js](upload-to-storage.js) | The same, sent to object storage such as S3 or R2 |
| [express.js](express.js) | A list as a route in Express, refreshed in the background |
| [site](site) | A large site that splits by ID and by month, as a server, as files or with the CLI |
| [stateless-sitemap.mjs](stateless-sitemap.mjs) | Sitemaps by ID range from a handler of your own, for several replicas or AWS Lambda |
| [read-website.js](read-website.js) | Every page that a website lists |
| [sitemap-to-json.js](sitemap-to-json.js) | A sitemap as one JSON object per line |
| [filter-sitemap.js](filter-sitemap.js) | Part of a sitemap as a new sitemap |
| [update-sitemap.js](update-sitemap.js) | Changed and added pages in one sitemap |
| [add-urls.js](add-urls.js) | URLs added to a set of sitemaps without writing all of it again |

`add-urls.js` still uses the functions of v10. Its replacement, `sitemap/live`, is planned for v11.1.
