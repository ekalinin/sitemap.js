import { join } from 'node:path';
import { mulberry32 } from './lib/prng.mjs';
import { REPO_ROOT } from './lib/scenario.mjs';

const MOCKS = join(REPO_ROOT, 'tests', 'mocks');
export const CORPUS_XML = join(MOCKS, 'perf-data.xml');
export const CORPUS_JSON_LINES = join(MOCKS, 'perf-data.json.txt');
export const CORPUS_SIZE = 21_753;

const WORDS = [
  'products',
  'blog',
  'news',
  'category',
  'item',
  'archive',
  'tags',
  'shop',
  'docs',
  'guides',
  'reference',
  'help',
  'about',
  'events',
  'videos',
  'media',
  'outdoor',
  'kitchen',
  'garden',
  'travel',
  'reviews',
  'deals',
  'support',
];
const NON_ASCII = ['café', 'straße', '日本語', 'niño', 'über', 'música'];
const HOST = 'https://www.example.com';

function makeUrl(rand, i) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const depth = 1 + Math.floor(rand() * 5);
  let path = '';
  for (let d = 0; d < depth; d++) {
    path += '/' + (rand() < 0.1 ? pick(NON_ASCII) : pick(WORDS));
  }
  path += `/${pick(WORDS)}-${i}`;
  const r = rand();
  if (r < 0.2) {
    path += `?page=${Math.floor(rand() * 50)}&sort=${pick(WORDS)}`;
  } else if (r < 0.3) {
    path += `?q=${pick(WORDS)}`;
  }
  return HOST + path;
}

export function* urlItems(size) {
  const rand = mulberry32(1);
  for (let i = 0; i < size; i++) {
    yield makeUrl(rand, i);
  }
}

const LANGS = ['en', 'de', 'fr', 'es', 'ja', 'pt-br'];

export function* richItems(size) {
  const rand = mulberry32(2);
  for (let i = 0; i < size; i++) {
    const date = new Date(Date.UTC(2024, 0, 1) + i * 60_000).toISOString();
    yield {
      url: makeUrl(rand, i),
      lastmod: date,
      changefreq: 'weekly',
      priority: 0.5,
      img: [
        { url: `${HOST}/img/${i}-a.jpg`, caption: `Image A & B for ${i}` },
        { url: `${HOST}/img/${i}-b.png`, title: `Second image ${i}` },
      ],
      video: [
        {
          thumbnail_loc: `${HOST}/thumbs/${i}.jpg`,
          title: `Video ${i}: <highlights> & extras`,
          description:
            `A seeded description for item ${i}, long enough to look like real copy. `.repeat(
              1 + Math.floor(rand() * 4)
            ),
          player_loc: `${HOST}/player?id=${i}&autoplay=0`,
          duration: 30 + Math.floor(rand() * 3000),
          publication_date: date,
          tag: ['seeded', 'bench'],
          family_friendly: 'yes',
        },
      ],
      news: {
        publication: { name: 'Example Times', language: 'en' },
        publication_date: date,
        title: `Headline number ${i}`,
      },
      links: LANGS.map((lang) => ({ lang, url: `${HOST}/${lang}/item-${i}` })),
    };
  }
}

export function* indexXml(size) {
  let chunk =
    '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  for (let i = 0; i < size; i++) {
    chunk += `  <sitemap><loc>${HOST}/sitemaps/sitemap-${i}.xml.gz</loc><lastmod>2024-01-01</lastmod></sitemap>\n`;
    if (chunk.length > 65_536) {
      yield Buffer.from(chunk);
      chunk = '';
    }
  }
  yield Buffer.from(`${chunk}</sitemapindex>\n`);
}
