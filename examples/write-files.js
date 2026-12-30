// Writes the URLs of a text file as sitemaps in a folder, with an index if they need more than one
//   node write-files.js urls.txt public
// The file has one entry per line: a URL, or a URL, a tab and a date, or a JSON object
import { createReadStream } from 'node:fs';
import { writeSitemap } from 'sitemap/files';
import { readLines } from 'sitemap/xml';

const [list, dir] = process.argv.slice(2);

const { count, files, robotsTxt } = await writeSitemap({
  hostname: 'https://example.com',
  entries: readLines(createReadStream(list)),
  dir,
});

console.log(`${count} pages in ${files.length} files`);
console.log(`Add this line to your robots.txt: ${robotsTxt}`);
