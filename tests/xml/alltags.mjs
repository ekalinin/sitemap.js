import { renderSitemap } from '../../dist/lib/xml/index.js';

const video = {
  thumbnail_loc: '/t.jpg?a=1&b=2',
  title: 'A <title> & more',
  description: 'A "description"',
  content_loc: '/v.mp4',
  player_loc: '/player',
  duration: 28_800,
  expiration_date: new Date(),
  rating: 4.5,
  view_count: 0,
  publication_date: '2026-12-01 10:00:00+01',
  tag: ['one', 'two'],
  family_friendly: false,
  restriction: { allow: ['DE', 'FR'] },
  requires_subscription: true,
  uploader: { name: 'Me', info: '/me' },
  platform: { deny: ['web', 'tv'] },
  live: true,
};
const news = {
  publication: { name: 'The Times', language: 'en' },
  publication_date: new Date(),
  title: 'News & more',
};
const page = {
  url: '/a?b=1&c=2',
  lastmod: '2026-12-01',
  changefreq: 'daily',
  priority: 0.5,
  img: ['/i.jpg', { url: '/j.jpg' }],
  video,
  news,
  links: [
    { lang: 'de', url: '/de' },
    { media: 'only screen and (max-width: 640px)', url: '/m' },
  ],
};
const without = (object, key) => ({ ...object, [key]: undefined });

// Every field, then what is left without each required or usable value
const entries = [
  '/',
  page,
  ...Object.keys(video).flatMap((key) => [
    { url: '/v', video: without(video, key) },
    { url: '/v', video: [{ ...video, [key]: '\u0000' }, video] },
  ]),
  ...Object.keys(news).flatMap((key) => [
    { url: '/n', news: without(news, key) },
    { url: '/n', news: { ...news, [key]: '' } },
  ]),
  {
    ...page,
    lastmod: '',
    changefreq: '',
    priority: 1e-7,
    img: '',
    links: [{}],
  },
];
process.stdout.write(
  await renderSitemap({
    hostname: 'https://example.com',
    entries,
    onIssue: () => undefined,
  })
);
