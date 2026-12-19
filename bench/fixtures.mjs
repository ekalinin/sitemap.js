import { mulberry32 } from './lib/prng.mjs';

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
