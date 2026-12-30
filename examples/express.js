// Serves a list as /sitemap.xml, for a server that runs as one process
//   npm install express
//   node express.js urls.txt
// For several servers, or for a serverless host, use the example in the site folder
import { createReadStream } from 'node:fs';
import express from 'express';
import { serveSitemap } from 'sitemap/files';
import { readLines } from 'sitemap/xml';

const [list] = process.argv.slice(2);
const app = express();

app.use(
  serveSitemap({
    hostname: 'https://example.com',
    // Runs at the first request, and for a refresh. Return your database's rows here
    entries: () => readLines(createReadStream(list)),
    maxAge: 3600,
  })
);
app.get('/', (req, res) => res.send('Welcome'));

app.listen(process.env.PORT ?? 3000, function () {
  console.log(`http://localhost:${this.address().port}/sitemap.xml`);
});
