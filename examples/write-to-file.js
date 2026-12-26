import { createWriteStream } from 'fs';
import { SitemapStream } from 'sitemap';

const sitemap = new SitemapStream({ hostname: 'http://example.com' });

const writeStream = createWriteStream('./sitemap.xml');
sitemap.pipe(writeStream);

sitemap.write({ url: '/page-1/', changefreq: 'daily', priority: 0.3 });
sitemap.write('/page-2');
sitemap.end();
