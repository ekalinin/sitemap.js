// Writes a long list to object storage, such as S3 or R2, without a local folder
//   node upload-to-storage.js
import { writeSitemap } from 'sitemap/files';

/** Replace this with your storage client, such as `s3.send(new PutObjectCommand({ Bucket, Key, Body, ContentType }))`. */
async function put(key, body, contentType) {
  console.log(`${key}: ${body.length} bytes of ${contentType}`);
}

// Replace this with your database. Put the oldest pages first, so that a new page changes only the last file
async function* products() {
  for (let id = 1; id <= 100_000; id++) yield { url: `/product/${id}` };
}

const { url, robotsTxt, needs } = await writeSitemap({
  hostname: 'https://example.com',
  // Where people find the files. If your site forwards /sitemap* to the storage, leave this out
  sitemapBase: 'https://cdn.example.com/',
  entries: products,
  // The index comes last. If an upload fails, the old index stays
  write: (name, content, { contentType }) => put(name, content, contentType),
});

console.log(`Submit ${url}`);
if (needs === 'robots.txt') {
  console.log(`Add to https://example.com/robots.txt: ${robotsTxt}`);
}
