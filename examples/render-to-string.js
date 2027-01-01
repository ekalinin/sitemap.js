// Prints a sitemap that has every kind of data that search engines use
//   node render-to-string.js
import { renderSitemap } from 'sitemap/xml';

const xml = await renderSitemap({
  hostname: 'https://example.com',
  entries: [
    '/',
    { url: '/about', lastmod: '2026-12-01' },
    { url: '/gallery', img: ['/images/one.jpg', '/images/two.jpg'] },
    {
      url: '/how-to-bake',
      video: {
        thumbnail_loc: '/videos/bake.jpg',
        title: 'How to bake bread',
        description: 'Four ingredients and one night of patience.',
        content_loc: '/videos/bake.mp4',
        duration: 600,
      },
    },
    {
      url: '/news/bakery-opens',
      news: {
        publication: { name: 'The Example Times', language: 'en' },
        // Google takes articles from the last two days
        publication_date: new Date(),
        title: 'A bakery opens in Example Town',
      },
    },
    // Each language version lists all of them, itself included
    ...['/en/contact', '/de/contact'].map((url) => ({
      url,
      links: [
        { lang: 'en', url: '/en/contact' },
        { lang: 'de', url: '/de/contact' },
      ],
    })),
  ],
});

console.log(xml);
