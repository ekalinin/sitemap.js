// Checks that what SitemapStream and SitemapIndexStream write at
// ErrorLevel.THROW is well-formed XML, and that the parsers read back the same
// items, however the bytes are split. Runs the compiled code in dist/ on every
// input in GROUPS. Run `npm run build` first.
//
// A new field goes in FIELDS, a new limit in the `sizes` group, and a new
// option that reaches the XML in the `options` group. Describe a change that
// the library makes to a value on purpose in expectedItem.
//
// Not covered: the other error levels, the entry cap, malformed input,
// `hostname`, `lastmodfile`, `lastmodDateOnly`, and three or more fields that
// interact.
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { assertWellFormedWriterOutput } from './strict-xml.mjs';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const DIST = path.join(ROOT, 'dist');

// Bugs that the current code is known to have. A `key` also hides any other
// violation that it matches, so match as little as possible.
const KNOWN_FINDINGS = [
  {
    name: 'SitemapStream writes page URLs that are not http or https',
    key: /^read-back \| values \| item\.url = "(ftp|mailto):/,
  },
  {
    name: 'SitemapStream writes page URLs over 2,048 characters',
    key: /^read-back \| sizes \| item\.url, characters = 2049$/,
  },
  {
    name: 'the parser drops dates that the writer accepts',
    key: /^read-back \| values \| (video|news)\.(expiration|publication)_date = "yesterday"$/,
  },
  {
    name: 'the writer accepts video numbers that the parser reads as another number',
    key: /^read-back \| values \| (video\.duration = 1\.5|video\.view_count = (1\.5|1e\+21))$/,
  },
];

// Each variant breaks one step. Add one for each new step that a mistake could
// break.
const VARIANTS = [
  {
    name: 'the parser drops years, months, times without seconds, and long fractions',
    file: 'lib/validation.js',
    find: 'W3C_DATE_REGEX.test(date)',
    replace: 'false',
    group: 'values',
    property: 'read-back',
  },
  {
    name: 'the parser matches elements by prefix, not by namespace',
    file: 'lib/sax-parser-stream.js',
    find: 'if (!uri) {',
    replace: 'if (true) {',
    group: 'chunks',
    property: 'any-chunks',
  },
  {
    name: 'text() does not escape "&"',
    file: 'lib/sitemap-xml.js',
    find: "return txt\n        .replace(amp, '&amp;')",
    replace: 'return txt',
    group: 'text',
    property: 'well-formed',
  },
  {
    name: 'otag() does not escape double quotes',
    file: 'lib/sitemap-xml.js',
    find: ".replace(quot, '&quot;')",
    replace: '',
    group: 'attribute',
    property: 'well-formed',
  },
  {
    name: 'text() keeps the noncharacter U+FFFE',
    file: 'lib/constants.js',
    find: '\\p{NChar}]',
    replace: ']',
    group: 'text',
    property: 'well-formed',
  },
  {
    name: 'text() leaves "&lt;" in a value alone instead of escaping its "&"',
    file: 'lib/sitemap-xml.js',
    find: 'const amp = /&/g;',
    replace: 'const amp = /&(?!lt;)/g;',
    group: 'text',
    property: 'read-back',
  },
  {
    name: 'text() writes a CR raw',
    file: 'lib/sitemap-xml.js',
    find: '.replace(cr, charRef)',
    replace: '',
    group: 'text',
    property: 'read-back',
  },
  {
    name: 'otag() writes tabs and line breaks raw',
    file: 'lib/sitemap-xml.js',
    find: '.replace(attrWhitespace, charRef)',
    replace: '',
    group: 'attribute',
    property: 'read-back',
  },
  {
    name: 'the stylesheet URL is not escaped',
    file: 'lib/sitemap-stream.js',
    find: ".replace(/&/g, '&amp;')",
    replace: '',
    group: 'options',
    property: 'well-formed',
  },
  {
    name: 'a custom namespace may contain "<"',
    file: 'lib/validation.js',
    find: '="[^"<>]*"$/',
    replace: '="[^">]*"$/',
    group: 'options',
    property: 'well-formed',
  },
  {
    name: 'a custom namespace may contain a raw "&"',
    file: 'lib/validation.js',
    find: 'if (hasUnescapedAmpersand(ns)) {',
    replace: 'if (false) {',
    group: 'options',
    property: 'well-formed',
  },
  {
    name: 'a custom namespace may repeat a built-in declaration',
    file: 'lib/validation.js',
    find: 'if (names.has(name)) {',
    replace: 'if (false) {',
    group: 'options',
    property: 'well-formed',
  },
  {
    name: 'the stylesheet URL may contain control characters',
    file: 'lib/validation.js',
    find: 'if (hasInvalidXMLChars(xslUrl)) {',
    replace: 'if (false) {',
    group: 'options',
    property: 'well-formed',
  },
  {
    name: 'a <url> does not declare the namespaces that the head left out',
    file: 'lib/sitemap-stream.js',
    find: 'if (!declarations)',
    replace: 'if (true)',
    group: 'options',
    property: 'well-formed',
  },
  {
    name: 'the parser keeps the current image after </image:image>',
    file: 'lib/sitemap-parser.js',
    find: 'this.currentImage = { ...imageTemplate };\n                break;',
    replace: 'break;',
    group: 'fields',
    property: 'read-back',
  },
  {
    name: 'the parser skips every link after an androidLink or ampLink',
    file: 'lib/sitemap-parser.js',
    find: 'this.dontpushCurrentLink = false;',
    replace: '',
    group: 'fields',
    property: 'read-back',
  },
  {
    name: 'the parser returns a link with media but no language as androidLink',
    file: 'lib/sitemap-parser.js',
    find: '(hreflang || media)',
    replace: 'hreflang',
    group: 'values',
    property: 'read-back',
  },
  {
    name: 'the writer drops a video rating of 0',
    file: 'lib/item-fields.js',
    find: "tag: TagNames['video:rating'],\n        write: 'ifDefined',",
    replace: "tag: TagNames['video:rating'],\n        write: 'ifTruthy',",
    group: 'values',
    property: 'read-back',
  },
  {
    name: 'the writer drops a video duration of 0',
    file: 'lib/item-fields.js',
    find: "write: 'ifTruthyOrZero',",
    replace: "write: 'ifTruthy',",
    group: 'values',
    property: 'read-back',
  },
  {
    name: 'the writer allows one news title character too many',
    file: 'lib/validation.js',
    find: 'title: LIMITS.MAX_NEWS_TITLE_LENGTH',
    replace: 'title: LIMITS.MAX_NEWS_TITLE_LENGTH + 1',
    group: 'sizes',
    property: 'read-back',
  },
  {
    name: 'the writer does not check the number of images, videos, and links',
    file: 'lib/validation.js',
    find: 'if (Array.isArray(list) && list.length > max) {',
    replace: 'if (false) {',
    group: 'sizes',
    property: 'read-back',
  },
  {
    name: 'the parser does not read <expires>',
    file: 'lib/sitemap-parser.js',
    find: 'this.currentItem.expires = formatSitemapDate(text);',
    replace: '',
    group: 'values',
    property: 'read-back',
  },
  {
    name: 'the writer does not convert a boolean allow_embed',
    file: 'lib/utils.js',
    find: "boolToYESNO(video['player_loc:allow_embed'])",
    replace: "video['player_loc:allow_embed']",
    group: 'values',
    property: 'read-back',
  },
  {
    name: 'the parser allows one news title character too few',
    file: 'lib/item-fields.js',
    find: 'textUpTo(LIMITS.MAX_NEWS_TITLE_LENGTH,',
    replace: 'textUpTo(LIMITS.MAX_NEWS_TITLE_LENGTH - 1,',
    group: 'sizes',
    property: 'read-back',
  },
  {
    name: 'the parser decodes each chunk of bytes by itself',
    file: 'lib/sax-parser-stream.js',
    find: 'this.saxParser.write(data);',
    replace: 'this.saxParser.write(data.toString());',
    group: 'chunks',
    property: 'any-chunks',
  },
  {
    name: 'the parser trims each piece of text instead of the joined value',
    file: 'lib/utils.js',
    find: 'charData += text;',
    replace: 'charData += text.trim();',
    group: 'chunks',
    property: 'any-chunks',
  },
  {
    name: 'the index writer does not validate URLs',
    file: 'lib/sitemap-index-stream.js',
    find: "validateURL(resolved, 'Sitemap index URL');",
    replace: '',
    group: 'index',
    property: 'read-back',
  },
  {
    name: 'the index writer does not escape URLs',
    file: 'lib/sitemap-index-stream.js',
    find: 'return escaped;',
    replace: 'return resolved;',
    group: 'index',
    property: 'read-back',
  },
  {
    name: 'the writer does not escape URLs other than the page, image and link URLs',
    file: 'lib/utils.js',
    find: 'return escapeURL(value, hostname);',
    replace: 'return value;',
    group: 'values',
    property: 'read-back',
  },
];

const print = (line) => process.stdout.write(`${line}\n`);
function silenceParserLogging() {
  for (const level of ['log', 'info', 'warn', 'error']) {
    console[level] = () => {};
  }
}
silenceParserLogging();

const SITEMAP = {
  write: (lib, items, options) =>
    collect(
      new lib.SitemapStream({
        level: lib.ErrorLevel.THROW,
        logger: false,
        ...options,
      }),
      items
    ),
  read: (lib, chunks) => lib.parseSitemap(Readable.from(chunks)),
  expected: expectedItem,
};
const INDEX = {
  write: (lib, items, options) =>
    collect(
      new lib.SitemapIndexStream({
        level: lib.ErrorLevel.THROW,
        logger: false,
        ...options,
      }),
      items
    ),
  read: (lib, chunks) => lib.parseSitemapIndex(Readable.from(chunks)),
  expected: ({ url, lastmod }) => ({
    url: href(url),
    lastmod: lastmod && new Date(lastmod).toISOString(),
  }),
};

function collect(stream, items) {
  return new Promise((resolve, reject) => {
    let xml = '';
    stream.on('data', (chunk) => (xml += chunk));
    stream.on('end', () => resolve(Buffer.from(xml)));
    stream.on('error', reject);
    Readable.from(items).pipe(stream);
  });
}

const charsTheWriterStrips =
  // eslint-disable-next-line no-control-regex
  /[\0-\x08\x0B\x0C\x0E-\x1F\x7F-\x84\x86-\x9F\uD800-\uDFFF\uFDD0-\uFDEF\uFFFE\uFFFF]|[\u{1FFFE}\u{1FFFF}\u{2FFFE}\u{2FFFF}\u{3FFFE}\u{3FFFF}\u{4FFFE}\u{4FFFF}\u{5FFFE}\u{5FFFF}\u{6FFFE}\u{6FFFF}\u{7FFFE}\u{7FFFF}\u{8FFFE}\u{8FFFF}\u{9FFFE}\u{9FFFF}\u{AFFFE}\u{AFFFF}\u{BFFFE}\u{BFFFF}\u{CFFFE}\u{CFFFF}\u{DFFFE}\u{DFFFF}\u{EFFFE}\u{EFFFF}\u{FFFFE}\u{FFFFF}\u{10FFFE}\u{10FFFF}]/gu;
const attrValue = (s) => s.replace(charsTheWriterStrips, '');
const textValue = (s) => attrValue(s).trim();
const isAttr = (key) => key.includes(':');
const href = (url) => new URL(url).toString();
const hrefIfPossible = (value) => (URL.canParse(value) ? href(value) : value);
const VIDEO_URLS = [
  'thumbnail_loc',
  'content_loc',
  'player_loc',
  'gallery_loc',
  'uploader:info',
];

function expectedItem(item) {
  const iso = (date) => date && new Date(date).toISOString();
  const strings = (source, urls = []) => {
    const out = {};
    for (const [key, value] of Object.entries(source)) {
      if (typeof value === 'boolean') out[key] = value ? 'yes' : 'no';
      else if (typeof value !== 'string') out[key] = value;
      else {
        const text = urls.includes(key) ? hrefIfPossible(value) : value;
        out[key] = isAttr(key) ? attrValue(text) : textValue(text) || undefined;
      }
    }
    return out;
  };
  const { fullPrecisionPriority, priority, news, ...rest } = item;
  return {
    ...rest,
    url: href(item.url),
    lastmod: iso(item.lastmod),
    expires: iso(item.expires),
    androidLink:
      item.androidLink && attrValue(hrefIfPossible(item.androidLink)),
    ampLink: item.ampLink && attrValue(hrefIfPossible(item.ampLink)),
    priority:
      priority === undefined || fullPrecisionPriority
        ? priority
        : Number(priority.toFixed(1)),
    img: (item.img ?? []).map((img) => strings(img, ['url', 'license'])),
    links: (item.links ?? []).map(({ lang, hreflang, media, url }) => ({
      lang: (lang || hreflang) && attrValue(lang || hreflang),
      media: media && attrValue(media),
      url: href(url),
    })),
    video: (item.video ?? []).map((video) => ({
      ...strings(video, VIDEO_URLS),
      tag: (video.tag ?? []).map(textValue).filter(Boolean),
    })),
    news: news && {
      ...strings(news),
      publication: strings(news.publication),
    },
  };
}

function difference(want, got, at = 'result') {
  if (Object.is(want, got)) return undefined;
  if (want && got && typeof want === 'object' && typeof got === 'object') {
    for (const key of new Set([...Object.keys(want), ...Object.keys(got)])) {
      const d = difference(want[key], got[key], `${at}.${key}`);
      if (d) return d;
    }
    return undefined;
  }
  return `${at} should be ${show(want)}, but is ${show(got)}`;
}

const show = (value) => {
  const s = JSON.stringify(value) ?? 'missing';
  return s.length > 120
    ? `${s.slice(0, 60)}…${s.slice(-40)} (${s.length} characters)`
    : s;
};

class Violation extends Error {
  constructor(property, message) {
    super(message);
    this.property = property;
  }
}

async function roundTrip(lib, format, items, { options, mayReject } = {}) {
  let xml;
  try {
    xml = await format.write(lib, items, options);
  } catch (err) {
    if (mayReject) return;
    throw new Violation('read-back', `the writer failed: ${err.message}`);
  }
  try {
    assertWellFormedWriterOutput(xml);
  } catch (err) {
    throw new Violation('well-formed', err.message);
  }
  let got;
  try {
    got = await format.read(lib, [xml]);
  } catch (err) {
    throw new Violation('read-back', `the parser failed: ${err.message}`);
  }
  const problem = difference(items.map(format.expected), got);
  if (problem) throw new Violation('read-back', problem);
}

const PAGE = 'https://example.com/';
const HOSTILE =
  'a & b < c > d "e" \'f\' &amp; &#60; ]]> <!-- x --> <![CDATA[y]]> é 😀 \u0001 \uFFFE end';

const BASE = {
  img: () => ({ url: `${PAGE}i.jpg` }),
  video: () => ({
    thumbnail_loc: `${PAGE}t.jpg`,
    title: 'title',
    description: 'description',
  }),
  link: () => ({ lang: 'en', url: `${PAGE}en` }),
  news: () => ({
    publication: { name: 'name', language: 'en' },
    publication_date: '2012-07-16',
    title: 'title',
  }),
};
const YES_NO = ['YES', 'NO', 'Yes', 'yes', 'No', 'no'];
const ALLOW_DENY = ['allow', 'deny'];
const URLS = ['a?b=1&c=2', "a'b", 'a b', 'é/😀', 'a#b', 'a%20b', '%3Cb%3E'].map(
  (s) => PAGE + s
);
// Every form at https://www.w3.org/TR/NOTE-datetime, which the sitemap
// protocol and Google's extensions require.
const W3C_DATES = [
  '2012',
  '2012-07',
  '2012-07-16',
  '2012-07-16T19:20+08:00',
  '2012-07-16T19:20Z',
  '2012-07-16T19:20:30+08:00',
  '2012-07-16T19:20:30Z',
  '2012-07-16T19:20:30.4Z',
  '2012-07-16T19:20:30.45Z',
  '2012-07-16T19:20:30.456Z',
];

const FIELDS = [
  { element: 'item', field: 'url', typical: `${PAGE}page`, values: URLS },
  {
    element: 'item',
    field: 'lastmod',
    typical: W3C_DATES[0],
    values: W3C_DATES,
  },
  {
    element: 'item',
    field: 'changefreq',
    typical: 'daily',
    values: ['always', 'hourly', 'weekly', 'monthly', 'yearly', 'never'],
  },
  {
    element: 'item',
    field: 'priority',
    typical: 0.5,
    values: Array.from({ length: 101 }, (_, n) => n / 100),
  },
  {
    element: 'item',
    field: 'priority',
    typical: 0.123,
    values: Array.from({ length: 1001 }, (_, n) => n / 1000).concat(1e-7),
    beside: { fullPrecisionPriority: true },
  },
  {
    element: 'item',
    field: 'expires',
    typical: W3C_DATES[2],
    values: W3C_DATES,
  },
  {
    element: 'item',
    field: 'androidLink',
    typical: 'android-app://com.example/https/a',
    values: [HOSTILE, ...URLS],
  },
  {
    element: 'item',
    field: 'ampLink',
    typical: `${PAGE}amp`,
    values: [HOSTILE, ...URLS],
  },
  { element: 'img', field: 'url', typical: `${PAGE}j.jpg`, values: URLS },
  { element: 'img', field: 'caption', typical: 'caption', values: [HOSTILE] },
  { element: 'img', field: 'title', typical: 'image title', values: [HOSTILE] },
  {
    element: 'img',
    field: 'geoLocation',
    typical: 'Limerick, Ireland',
    values: [HOSTILE],
  },
  {
    element: 'img',
    field: 'license',
    typical: `${PAGE}license`,
    values: [HOSTILE, ...URLS],
  },
  {
    element: 'video',
    field: 'thumbnail_loc',
    typical: `${PAGE}u.jpg`,
    values: [HOSTILE, ...URLS],
  },
  {
    element: 'video',
    field: 'title',
    typical: 'other title',
    values: [HOSTILE],
  },
  {
    element: 'video',
    field: 'description',
    typical: 'other description',
    values: [HOSTILE],
  },
  {
    element: 'video',
    field: 'content_loc',
    typical: `${PAGE}v.mp4`,
    values: [HOSTILE, ...URLS],
  },
  {
    element: 'video',
    field: 'player_loc',
    typical: `${PAGE}player`,
    values: [HOSTILE, ...URLS],
  },
  {
    element: 'video',
    field: 'player_loc:autoplay',
    typical: 'ap=1&b=2',
    values: [HOSTILE],
    beside: { player_loc: `${PAGE}p` },
  },
  {
    element: 'video',
    field: 'player_loc:allow_embed',
    typical: YES_NO[0],
    values: [...YES_NO, true, false],
    beside: { player_loc: `${PAGE}p` },
  },
  {
    element: 'video',
    field: 'duration',
    typical: 600,
    values: [...Array(28801).keys()],
  },
  {
    element: 'video',
    field: 'expiration_date',
    typical: W3C_DATES[2],
    values: W3C_DATES,
  },
  {
    element: 'video',
    field: 'rating',
    typical: 2.5,
    values: Array.from({ length: 501 }, (_, n) => n / 100),
  },
  {
    element: 'video',
    field: 'view_count',
    typical: 7,
    values: [0, 1, 2 ** 31, 1e15, 2 ** 53, 1e20],
  },
  {
    element: 'video',
    field: 'publication_date',
    typical: W3C_DATES[2],
    values: W3C_DATES,
  },
  { element: 'video', field: 'category', typical: 'Baking', values: [HOSTILE] },
  {
    element: 'video',
    field: 'family_friendly',
    typical: YES_NO[0],
    values: [...YES_NO, true, false],
  },
  {
    element: 'video',
    field: 'restriction',
    typical: 'IE GB US CA',
    values: ['IE'],
    beside: { 'restriction:relationship': 'allow' },
  },
  {
    element: 'video',
    field: 'restriction:relationship',
    typical: ALLOW_DENY[0],
    values: ALLOW_DENY,
    beside: { restriction: 'IE' },
  },
  {
    element: 'video',
    field: 'gallery_loc',
    typical: `${PAGE}gallery`,
    values: [HOSTILE, ...URLS],
  },
  {
    element: 'video',
    field: 'gallery_loc:title',
    typical: 'Gallery',
    values: [HOSTILE],
    beside: { gallery_loc: `${PAGE}gallery` },
  },
  { element: 'video', field: 'price', typical: '1.99', values: [HOSTILE] },
  {
    element: 'video',
    field: 'price:resolution',
    typical: 'HD',
    values: ['hd', 'sd', 'SD'],
    beside: { price: '1' },
  },
  {
    element: 'video',
    field: 'price:currency',
    typical: 'USD',
    values: [],
    beside: { price: '1' },
  },
  {
    element: 'video',
    field: 'price:type',
    typical: 'rent',
    values: ['purchase', 'RENT', 'PURCHASE'],
    beside: { price: '1' },
  },
  {
    element: 'video',
    field: 'requires_subscription',
    typical: YES_NO[0],
    values: [...YES_NO, true, false],
  },
  {
    element: 'video',
    field: 'uploader',
    typical: 'GrillyMcGrillerson',
    values: [HOSTILE],
  },
  {
    element: 'video',
    field: 'uploader:info',
    typical: `${PAGE}users/g`,
    values: [HOSTILE, ...URLS],
    beside: { uploader: 'u' },
  },
  {
    element: 'video',
    field: 'platform',
    typical: 'tv',
    values: ['web mobile tv'],
  },
  {
    element: 'video',
    field: 'platform:relationship',
    typical: ALLOW_DENY[0],
    values: ALLOW_DENY,
    beside: { platform: 'tv' },
  },
  {
    element: 'video',
    field: 'live',
    typical: YES_NO[0],
    values: [...YES_NO, true, false],
  },
  { element: 'video', field: 'id', typical: 'id-1', values: [HOSTILE] },
  {
    element: 'video',
    field: 'tag',
    typical: ['one', 'two'],
    values: [[HOSTILE]],
  },
  {
    element: 'link',
    field: 'lang',
    typical: 'de',
    values: ['en-us', 'x-default', HOSTILE],
  },
  {
    element: 'link',
    field: 'hreflang',
    typical: 'fr',
    values: [HOSTILE],
    beside: { lang: undefined },
  },
  {
    element: 'link',
    field: 'media',
    typical: 'only screen and (max-width: 640px)',
    values: [HOSTILE],
    beside: { lang: undefined },
  },
  { element: 'link', field: 'url', typical: `${PAGE}fr`, values: URLS },
  {
    element: 'news',
    field: 'access',
    typical: 'Registration',
    values: ['Subscription'],
  },
  {
    element: 'news',
    field: 'genres',
    typical: 'Blog',
    values: ['PressRelease, Blog'],
  },
  {
    element: 'news',
    field: 'publication_date',
    typical: W3C_DATES[2],
    values: W3C_DATES,
  },
  { element: 'news', field: 'title', typical: 'news title', values: [HOSTILE] },
  {
    element: 'news',
    field: 'keywords',
    typical: 'business, merger',
    values: [HOSTILE],
  },
  {
    element: 'news',
    field: 'stock_tickers',
    typical: 'NASDAQ:A',
    values: ['NASDAQ:A, NASDAQ:B'],
  },
  {
    element: 'news',
    field: 'publication.name',
    typical: 'The Example Times',
    values: [HOSTILE],
  },
  {
    element: 'news',
    field: 'publication.language',
    typical: 'fr',
    values: ['zh-cn', 'zh-tw', 'deu'],
  },
].map((f) => ({
  ...f,
  name: `${f.element}.${f.field}${f.beside?.fullPrecisionPriority ? ' at full precision' : ''}`,
  values: [f.typical, ...f.values],
  takesAnyText: f.values.includes(HOSTILE),
}));
const TAGS_ONLY_READ = ['mobile:mobile'];

const fieldNamed = (name) => FIELDS.find((f) => f.name === name);

function addField(item, { element, field, beside }, value, inNewElement) {
  let target = item;
  if (element === 'news') {
    target = item.news ??= BASE.news();
  } else if (element !== 'item') {
    const list = (item[element === 'link' ? 'links' : element] ??= []);
    if (!list.length || inNewElement) list.push(BASE[element]());
    target = list.at(-1);
  }
  Object.assign(target, beside);
  if (field.startsWith('publication.')) {
    target.publication[field.slice('publication.'.length)] = value;
  } else {
    target[field] = value;
  }
  return item;
}
const withField = (field, value) => addField({ url: PAGE }, field, value);

const range = function* (from, to) {
  for (let n = from; n <= to; n++) yield n;
};

const SYMBOLS = [
  ...['&', '<', '>', '"', "'", '[', ']', '!', '-', '?', '/', '=', '#', ';'],
  ...[' ', '\t', '\n', '\r', '\u00A0', '\u0085', '\u2028', '\uFEFF'],
  ...['a', 'x', '3', 'é', '😀', '\uD83D', '\uDE00', '\u0001', '\uFFFE'],
  'amp;',
  'lt;',
];

function* words(length) {
  if (length === 0) yield '';
  else for (const w of words(length - 1)) for (const s of SYMBOLS) yield w + s;
}
function* everyCodePoint() {
  for (const n of range(0, 0x10ffff)) yield String.fromCodePoint(n);
}

const printable = (s) =>
  s.length <= 8
    ? JSON.stringify(s).replace(
        /[^\x20-\x7e]/g,
        (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
      )
    : show(s);

class Report {
  constructor(isDone = () => false) {
    this.found = new Map();
    this.count = 0;
    this.notes = [];
    this.isDone = isDone;
    this.done = false;
  }

  add(group, input, err) {
    if (!(err instanceof Violation)) throw err;
    const key = `${err.property} | ${group} | ${input}`;
    if (!this.found.has(key)) this.found.set(key, err.message);
    this.done ||= this.isDone(err.property, key);
  }
}

async function shrinkLeak(run, batch) {
  const failure = (list) =>
    run(list).then(
      () => undefined,
      (err) => err
    );
  let leaked = batch;
  while (await failure(leaked.slice(1))) leaked = leaked.slice(1);
  while (await failure(leaked.slice(0, -1))) leaked = leaked.slice(0, -1);
  return { leaked, violation: await failure(leaked) };
}

async function tryCases(report, lib, group, cases, options, format = SITEMAP) {
  const size = 200;
  for (let i = 0; i < cases.length && !report.done; i += size) {
    const batch = cases.slice(i, i + size);
    report.count += batch.length;
    const run = (list) =>
      roundTrip(
        lib,
        format,
        list.flatMap((c) => c.items),
        options
      );
    try {
      await run(batch);
      continue;
    } catch (err) {
      if (!(err instanceof Violation)) throw err;
    }
    let explained = false;
    for (const one of batch) {
      try {
        await run([one]);
      } catch (err) {
        explained = true;
        report.add(group, one.input, err);
      }
    }
    if (explained) continue;
    const { leaked, violation } = await shrinkLeak(run, batch);
    const input = `${leaked[0].input}; followed by ${leaked.at(-1).input}`;
    report.add(group, input, violation);
  }
}

async function tryStrings(report, lib, group, strings, itemFor, isAttribute) {
  const minimal = [];
  const test = async (list) => {
    try {
      const value = `a${list.join('a')}a`;
      await roundTrip(lib, SITEMAP, [itemFor(value)]);
      return;
    } catch (err) {
      if (list.length === 1) {
        if (!minimal.some((m) => list[0].includes(m))) {
          minimal.push(list[0]);
          report.add(group, printable(list[0]), err);
        }
        return;
      }
    }
    const unexplained = list.filter((s) => !minimal.some((m) => s.includes(m)));
    if (unexplained.length < list.length) {
      if (unexplained.length) await test(unexplained);
      return;
    }
    const half = list.length >> 1;
    await test(list.slice(0, half));
    if (!report.done) await test(list.slice(half));
  };
  let batch = [];
  for (const s of strings()) {
    if (minimal.some((m) => s.includes(m))) continue;
    batch.push(s);
    report.count++;
    if (batch.length === 2000) {
      await test(batch);
      batch = [];
      if (report.done) return;
    }
  }
  if (batch.length) await test(batch);
  if (!isAttribute && !report.done) {
    const cases = [...words(1), ...words(2)]
      .filter((s) => !minimal.some((m) => s.includes(m)))
      .map((s) => ({
        input: `whole value ${printable(s)}`,
        items: [itemFor(s)],
      }));
    await tryCases(report, lib, group, cases);
  }
}

function* allStrings() {
  yield* everyCodePoint();
  for (const length of range(2, 4)) yield* words(length);
}

const GROUPS = {
  text: (report, lib) =>
    tryStrings(report, lib, 'text', allStrings, (value) =>
      withField(fieldNamed('img.geoLocation'), value)
    ),

  attribute: (report, lib) =>
    tryStrings(
      report,
      lib,
      'attribute',
      allStrings,
      (value) => withField(fieldNamed('video.uploader:info'), value),
      true
    ),

  async values(report, lib) {
    for (const f of FIELDS) {
      const cases = [...new Set(f.values)].map((value) => ({
        input: `${f.name} = ${show(value)}`,
        items: [withField(f, value)],
      }));
      await tryCases(report, lib, 'values', cases);
    }
    const doubtful = [
      ...['ftp://example.com/a', 'mailto:a@example.com', 'HTTP://EXAMPLE.COM']
        .concat('https://example.com/a\tb', 'relative')
        .map((v) => ['item.url', v]),
      ['item.lastmod', 'yesterday'],
      ['video.expiration_date', 'yesterday'],
      ['video.publication_date', 'yesterday'],
      ['news.publication_date', 'yesterday'],
      ['item.priority', 1.1],
      ['video.duration', 1.5],
      ['video.view_count', 1.5],
      ['video.view_count', 1e21],
    ].map(([name, value]) => ({
      input: `${name} = ${show(value)}`,
      items: [withField(fieldNamed(name), value)],
    }));
    for (const one of doubtful) {
      await tryCases(report, lib, 'values', [one], { mayReject: true });
    }
  },

  async fields(report, lib) {
    const all = FIELDS.map((f) => withField(f, f.typical));
    let xml = '';
    try {
      xml = String(await SITEMAP.write(lib, all));
    } catch (err) {
      report.notes.push(`looking for unlisted tags: ${err.message}`);
    }
    const missing = Object.values(lib.TagNames).filter(
      (tag) =>
        !TAGS_ONLY_READ.includes(tag) && !new RegExp(`<${tag}[ />]`).test(xml)
    );
    if (xml && missing.length) {
      report.add(
        'fields',
        `unwritten tags ${missing}`,
        new Violation(
          'coverage',
          'If the writer is right, add a field that writes them to FIELDS in tests/exhaustive/round-trip.mjs.'
        )
      );
    }
    const usable = [];
    for (const f of FIELDS) {
      try {
        await roundTrip(lib, SITEMAP, [withField(f, f.typical)]);
        usable.push(f);
      } catch (err) {
        if (!(err instanceof Violation)) throw err;
        report.notes.push(`pairs with ${f.name}, which fails by itself`);
      }
    }
    const cases = [];
    for (const a of usable) {
      for (const b of usable) {
        const first = () => withField(a, a.typical);
        const add = (where, items) =>
          cases.push({ input: `${a.name}, then ${b.name} ${where}`, items });
        const value = b.typical;
        add('in the same element', [addField(first(), b, value)]);
        add('in the next element', [addField(first(), b, value, true)]);
        add('in the next item', [first(), withField(b, value)]);
      }
    }
    await tryCases(report, lib, 'fields', cases);
  },

  async sizes(report, lib) {
    const fill = (n) => 'x'.repeat(n);
    const text = (name, max) => [
      `${name}, characters`,
      max,
      (n) => withField(fieldNamed(name), fill(n)),
    ];
    const list = (key, element, max) => [
      `${key}, elements`,
      max,
      (n) => ({ url: PAGE, [key]: Array.from({ length: n }, BASE[element]) }),
    ];
    const sizes = [
      ['item.url, characters', 2048, (n) => ({ url: PAGE.padEnd(n, 'x') })],
      text('img.caption', 512),
      text('img.title', 512),
      text('img.geoLocation', 65536),
      text('video.title', 100),
      text('video.description', 2048),
      text('video.category', 256),
      text('news.title', 200),
      text('news.publication.name', 256),
      text('news.keywords', 65536),
      text('video.uploader', 65536),
      [
        'video.tag, characters',
        65536,
        (n) => withField(fieldNamed('video.tag'), ['x', fill(n)]),
      ],
      [
        'video.tag, elements',
        32,
        (n) => withField(fieldNamed('video.tag'), Array(n).fill('x')),
      ],
      list('img', 'img', 1000),
      list('video', 'video', 100),
      list('links', 'link', 100),
    ];
    for (const [name, max, make] of sizes) {
      for (const n of [max, max + 1]) {
        await tryCases(
          report,
          lib,
          'sizes',
          [{ input: `${name} = ${n}`, items: [make(n)] }],
          { mayReject: n > max }
        );
      }
    }
  },

  async options(report, lib) {
    const attempt = async (
      input,
      options,
      { items = [{ url: PAGE }], mayReject = true } = {}
    ) => {
      if (report.done) return;
      report.count++;
      try {
        await roundTrip(lib, SITEMAP, items, { options, mayReject });
      } catch (err) {
        report.add('options', input, err);
      }
    };
    const chars = [...range(0, 0xff)].map((n) => String.fromCharCode(n));
    const strings = new Set([...chars, ...SYMBOLS, ...words(2)]);
    const places = {
      xslUrl: (s) => ({ xslUrl: `${PAGE}a${s}b` }),
      'xmlns.custom value': (s) => ({
        xmlns: { custom: [`xmlns:x="a${s}b"`] },
      }),
    };
    for (const [place, options] of Object.entries(places)) {
      const minimal = [];
      for (const s of strings) {
        if (minimal.some((m) => s.includes(m))) continue;
        const before = report.found.size;
        await attempt(`${place} containing ${printable(s)}`, options(s));
        if (report.found.size > before) minimal.push(s);
      }
    }
    const custom = {
      'a prefix that the library also declares': [
        'xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"',
      ],
      'the same declaration twice': ['xmlns:x="urn:x"', 'xmlns:x="urn:x"'],
      'xsi:schemaLocation without xmlns:xsi': ['xsi:schemaLocation="a b"'],
      'xsi:schemaLocation with xmlns:xsi': [
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
        'xsi:schemaLocation="a b"',
      ],
    };
    for (const [input, list] of Object.entries(custom)) {
      await attempt(
        `xmlns.custom has ${input}`,
        {
          xmlns: { video: true, custom: list },
        },
        { mayReject: !input.includes('with xmlns:xsi') }
      );
    }
    for (const bits of range(0, 15)) {
      const xmlns = {
        news: !!(bits & 1),
        xhtml: !!(bits & 2),
        image: !!(bits & 4),
        video: !!(bits & 8),
      };
      const uses = {
        news: 'news.title',
        xhtml: 'link.lang',
        image: 'img.url',
        video: 'video.title',
      };
      for (const [ns, name] of Object.entries(uses)) {
        const f = fieldNamed(name);
        await attempt(
          `xmlns.${ns} is ${xmlns[ns]}, item has ${f.element}`,
          { xmlns },
          { items: [withField(f, f.typical)], mayReject: false }
        );
      }
    }
  },

  async index(report, lib) {
    const cases = [...new Set([...words(1), ...words(2)])].map((s) => ({
      input: `url containing ${printable(s)}`,
      items: [{ url: `${PAGE}a${s}b` }],
    }));
    const kept = [];
    for (const one of cases) {
      if (kept.some((s) => one.items[0].url.includes(s))) continue;
      const before = report.found.size;
      await tryCases(report, lib, 'index', [one], { mayReject: true }, INDEX);
      if (report.found.size > before) {
        kept.push(one.items[0].url.slice(PAGE.length + 1, -1));
      }
    }
    const url = `${PAGE}s.xml`;
    const more = [
      ...W3C_DATES.map((lastmod) => [`lastmod = ${lastmod}`, { url, lastmod }]),
      ...['ftp://example.com/a', 'relative', PAGE.padEnd(2048, 'x')]
        .concat(PAGE.padEnd(2049, 'x'))
        .map((u) => [`url = ${show(u)}`, { url: u }]),
    ];
    for (const [input, item] of more) {
      const valid = item.url.startsWith(PAGE) && item.url.length <= 2048;
      await tryCases(
        report,
        lib,
        'index',
        [{ input, items: [item] }],
        { mayReject: !valid },
        INDEX
      );
    }
  },

  async chunks(report, lib) {
    const everyField = { url: PAGE };
    for (const f of FIELDS) {
      const value = f.takesAnyText ? 'a & é 😀 b' : f.typical;
      addField(everyField, f, value);
    }
    everyField.links[0].lang = 'en';
    const ours = await SITEMAP.write(lib, [everyField, { url: URLS[3] }]);

    const foreign = Buffer.from(
      `\uFEFF<?xml version='1.0' encoding='UTF-8'?>\r\n<!-- é -->\r\n<urlset xmlns='http://www.sitemaps.org/schemas/sitemap/0.9' xmlns:image='http://www.google.com/schemas/sitemap-image/1.1'>\r\n  <url><loc> https://example.com/?a=1&amp;b=<![CDATA[2&c]]>&#x3D;3 </loc><!-- x -->\r\n    <image:image><image:loc>https://example.com/é😀</image:loc><image:caption>a &#233;\r\n<![CDATA[ <b> ]] 😀 ]]> c</image:caption></image:image>\r\n  </url>\r\n</urlset>\r\n`
    );
    const short = Buffer.from(
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${PAGE}é&amp; <![CDATA[ 😀 ]]>\r\nb</loc></url></urlset>`
    );
    const index = Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${PAGE}é?a&amp;😀</loc><lastmod>2012-07-16</lastmod></sitemap></sitemapindex>`
    );
    const prefixed = Buffer.from(
      `<s:urlset xmlns:s="http://www.sitemaps.org/schemas/sitemap/0.9"><s:url><s:loc>${PAGE}</s:loc><image xmlns="http://www.google.com/schemas/sitemap-image/1.1"><loc>${PAGE}i</loc></image><x:loc xmlns:x="urn:x">${PAGE}x</x:loc></s:url></s:urlset>`
    );
    const plain = { img: [], video: [], links: [] };
    const documents = [
      [
        'a sitemap with every field',
        SITEMAP,
        ours,
        await SITEMAP.read(lib, [ours]),
      ],
      [
        'a sitemap from another tool',
        SITEMAP,
        foreign,
        [
          {
            ...plain,
            url: `${PAGE}?a=1&b=2&c=3`,
            img: [{ url: `${PAGE}é😀`, caption: 'a é\n <b> ]] 😀  c' }],
          },
        ],
      ],
      [
        'a sitemap with other prefixes',
        SITEMAP,
        prefixed,
        [{ ...plain, url: PAGE, img: [{ url: `${PAGE}i` }] }],
      ],
      [
        'a short sitemap',
        SITEMAP,
        short,
        [{ ...plain, url: `${PAGE}é&  😀 \nb` }],
      ],
      [
        'a sitemap index',
        INDEX,
        index,
        [{ url: `${PAGE}é?a&😀`, lastmod: '2012-07-16' }],
      ],
    ];
    for (const [name, format, bytes, want] of documents) {
      for (const [kind, whole] of [
        ['bytes', bytes],
        ['characters', bytes.toString()],
      ]) {
        const attempt = async (how, chunks) => {
          if (report.done) return;
          report.count++;
          let problem;
          try {
            problem = difference(want, await format.read(lib, chunks));
          } catch (err) {
            problem = `the parser failed: ${err.message}`;
          }
          if (problem) {
            report.add(
              'chunks',
              `${name}, ${kind}`,
              new Violation('any-chunks', `${how}: ${problem}`)
            );
          }
        };
        const part = (from, to) => whole.slice(from, to);
        await attempt('not split', [whole]);
        for (const i of range(1, whole.length - 1)) {
          await attempt(`split at ${i}`, [part(0, i), part(i)]);
        }
        for (const size of range(1, 64)) {
          const chunks = [];
          for (let i = 0; i < whole.length; i += size) {
            chunks.push(part(i, i + size));
          }
          await attempt(`chunks of ${size}`, chunks);
        }
        if (bytes !== short) continue;
        for (const i of range(1, whole.length - 2)) {
          for (const j of range(i + 1, whole.length - 1)) {
            await attempt(`split at ${i} and ${j}`, [
              part(0, i),
              part(i, j),
              part(j),
            ]);
          }
        }
      }
    }
  },
};

const load = (dir) => import(pathToFileURL(path.join(dir, 'index.js')).href);

function loadsModules(source) {
  const visit = (node) =>
    ts.isImportDeclaration(node) ||
    (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) ||
    (ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword) ||
    (ts.isIdentifier(node) &&
      ['require', 'createRequire', 'getBuiltinModule'].includes(node.text)) ||
    ts.forEachChild(node, visit) === true;
  return visit(
    ts.createSourceFile('judge.mjs', source, ts.ScriptTarget.Latest)
  );
}

async function checkCode(lib) {
  const judge = await fs.readFile(
    new URL('strict-xml.mjs', import.meta.url),
    'utf8'
  );
  if (loadsModules(judge)) {
    throw new Error(
      'strict-xml.mjs judges the XML that lib/ writes, so it must not import anything, or a bug shared with lib/ or sax would pass.'
    );
  }
  let code = 0;
  const seen = new Map(KNOWN_FINDINGS.map((f) => [f, []]));
  for (const [group, run] of Object.entries(GROUPS)) {
    const report = new Report();
    await run(report, lib);
    for (const [key, message] of report.found) {
      const known = KNOWN_FINDINGS.find((f) => f.key.test(key));
      if (known) {
        seen.get(known).push([key, message]);
      } else {
        print(`FAIL: ${key}\n  ${message}`);
        code = 1;
      }
    }
    for (const note of report.notes) print(`SKIPPED: ${note}`);
    const { size } = report.found;
    print(
      `${size ? 'CHECKED' : 'PASS'}: ${group}, ${report.count} inputs${size ? `, ${size} violations` : ''}`
    );
  }
  for (const [{ name }, hits] of seen) {
    if (!hits.length) {
      print(`FIXED: "${name}" no longer occurs; remove it from KNOWN_FINDINGS`);
      code = 1;
      continue;
    }
    const [key, message] = hits[0];
    print(`KNOWN FINDING: ${name} (${hits.length} inputs), such as:`);
    print(`  ${key}\n  ${message}`);
    code ||= 2;
  }
  return code;
}

async function checkVariants() {
  // Inside node_modules so that the copies resolve dependencies and stay out
  // of git.
  const cache = path.join(ROOT, 'node_modules/.cache');
  await fs.mkdir(cache, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(cache, 'verify-round-trip-'));
  let code = 0;
  try {
    for (const [n, variant] of VARIANTS.entries()) {
      const { name, file, find, replace, group, property } = variant;
      const source = await fs.readFile(path.join(DIST, file), 'utf8');
      if (source.split(find).length !== 2) {
        print(`STALE: variant "${name}" no longer matches dist/${file}`);
        code = 1;
        continue;
      }
      const dir = path.join(tmp, String(n));
      await fs.cp(DIST, dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'package.json'), '{"type":"module"}');
      await fs.writeFile(
        path.join(dir, file),
        source.replace(find, () => replace)
      );
      let caught;
      const report = new Report((violated, key) => {
        if (
          violated === property &&
          !KNOWN_FINDINGS.some((f) => f.key.test(key))
        ) {
          caught ??= key;
        }
        return caught !== undefined;
      });
      await GROUPS[group](report, await load(dir));
      if (!caught) code = 1;
      print(
        `${caught ? 'CAUGHT' : 'MISSED'}: ${name} (${caught ?? `expected ${property} in ${group}`})`
      );
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
  return code;
}

const only = process.argv[2];
let code = 0;
if (only !== '--variants') code = await checkCode(await load(DIST));
if (only !== '--code' && (await checkVariants())) code = 1;
process.exitCode = code;
