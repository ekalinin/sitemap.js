// Prints each page that a website lists, with its date
//   node read-website.js https://example.com/sitemap.xml
import { readSet } from 'sitemap/xml';

const [address] = process.argv.slice(2);
const host = new URL(address).host;

const open = async (url) => {
  // An index can name any address, so choose which ones you request
  if (new URL(url).host !== host) return undefined;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.body;
};

for await (const { url, lastmod = '' } of readSet(address, open)) {
  console.log(`${url}\t${lastmod}`);
}
