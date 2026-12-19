// Bounded, exhaustive check that what SitemapStream and SitemapIndexStream
// write is well-formed XML, and that parseSitemap and parseSitemapIndex read
// back what was written, however the bytes are split into chunks. Runs the
// compiled code in dist/. See SKILL.md for the properties and the scope.
//
//   node check.mjs              check the code, then the broken variants
//   node check.mjs --code       check the code only
//   node check.mjs --variants   check only that each broken variant fails
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertWellFormed } from './strict-xml.mjs';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..'
);
const DIST = path.join(ROOT, 'dist');

// Violations that the current code is known to have. A violation is known if
// its key, "property | group | input", matches `key`. SKILL.md describes each.
const KNOWN_FINDINGS = [
  {
    name: 'SitemapStream writes page URLs that are not valid Sitemap URLs',
    key: /^read-back \| (values \| item\.url = "(ftp|mailto):|sizes \| item\.url, characters = 2049$)/,
  },
  {
    name: 'the parser drops dates that the writer accepts',
    key: /^read-back \| values \| (video|news)\.(expiration|publication)_date = "(2012|2012-07|2012-07-16T19:20(Z|\+08:00)|2012-07-16T19:20:30\.45?Z|yesterday)"$/,
  },
  {
    name: 'the parser drops or cuts values over a limit that the writer does not check',
    key: /^read-back \| sizes \| (img\.(caption|title), characters = 513|img\.geoLocation, characters = 65537|news\.title, characters = 201|news\.publication\.name, characters = 257|img, elements = 1001|(video|links), elements = 101)$/,
  },
  {
    name: 'the parser does not read <expires>',
    key: /^read-back \| values \| item\.expires = /,
  },
  {
    name: 'the writer drops a video duration of 0',
    key: /^read-back \| values \| video\.duration = 0$/,
  },
  {
    name: 'the writer accepts video numbers that the parser reads as another number',
    key: /^read-back \| values \| (video\.duration = 1\.5|video\.view_count = (1\.5|1e\+21))$/,
  },
  {
    name: 'line breaks and tabs are written raw, so every XML reader changes them',
    key: /^read-back \| (text \| "\\r"|attribute \| "\\[tnr]"|index \| url containing "\\r")$/,
  },
];

// Each variant breaks one step of the code. `find` must occur exactly once in
// the compiled file, so a variant that no longer applies fails loudly. `group`
// is the group of inputs that must catch it.
const VARIANTS = [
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
    find: "if (resolved.includes('&')) {",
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
    find: 'if (!missing.length)',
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
    find: 'this.dontpushCurrentLink = false; // Reset flag for next link',
    replace: '',
    group: 'fields',
    property: 'read-back',
  },
  {
    name: 'the writer drops a video rating of 0',
    file: 'lib/sitemap-item-stream.js',
    find: 'if (video.rating !== undefined) {',
    replace: 'if (video.rating) {',
    group: 'values',
    property: 'read-back',
  },
  {
    name: 'the parser allows one news title character too few',
    file: 'lib/sitemap-parser.js',
    find: '<=\n                    LIMITS.MAX_NEWS_TITLE_LENGTH',
    replace: '<\n                    LIMITS.MAX_NEWS_TITLE_LENGTH',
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
    find: "validateURL(url, 'Sitemap index URL');",
    replace: '',
    group: 'index',
    property: 'read-back',
  },
];

// The parsers log each value they drop. The comparison reports those instead.
const print = (line) => process.stdout.write(`${line}\n`);
for (const level of ['log', 'info', 'warn', 'error']) console[level] = () => {};

// ---------------------------------------------------------------- the code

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
    url: textValue(url),
    lastmod: lastmod && new Date(lastmod).toISOString(),
  }),
};

/** Runs `items` through a writer stream and resolves with its bytes. */
function collect(stream, items) {
  return new Promise((resolve, reject) => {
    let xml = '';
    stream.on('data', (chunk) => (xml += chunk));
    stream.on('end', () => resolve(Buffer.from(xml)));
    stream.on('error', reject);
    Readable.from(items).pipe(stream);
  });
}

// -------------------------------------------------------- what is expected

// Changes the library makes on purpose: it removes characters that XML 1.0
// forbids or discourages, and the parser trims text (ADR 0001).
const removed =
  // eslint-disable-next-line no-control-regex
  /[\0-\x08\x0B\x0C\x0E-\x1F\x7F-\x84\x86-\x9F\uD800-\uDFFF\uFDD0-\uFDEF\uFFFE\uFFFF]|[\u{1FFFE}\u{1FFFF}\u{2FFFE}\u{2FFFF}\u{3FFFE}\u{3FFFF}\u{4FFFE}\u{4FFFF}\u{5FFFE}\u{5FFFF}\u{6FFFE}\u{6FFFF}\u{7FFFE}\u{7FFFF}\u{8FFFE}\u{8FFFF}\u{9FFFE}\u{9FFFF}\u{AFFFE}\u{AFFFF}\u{BFFFE}\u{BFFFF}\u{CFFFE}\u{CFFFF}\u{DFFFE}\u{DFFFF}\u{EFFFE}\u{EFFFF}\u{FFFFE}\u{FFFFF}\u{10FFFE}\u{10FFFF}]/gu;
const attrValue = (s) => s.replace(removed, '');
const textValue = (s) => attrValue(s).trim();
const isAttr = (key) => key.includes(':');

/** The item that parsing must return for `item`, from the documentation. */
function expectedItem(item) {
  const href = (url) => new URL(url).toString();
  const iso = (date) => date && new Date(date).toISOString();
  const strings = (source, urls = []) => {
    const out = {};
    for (const [key, value] of Object.entries(source)) {
      if (typeof value === 'boolean') out[key] = value ? 'yes' : 'no';
      else if (typeof value !== 'string') out[key] = value;
      else if (urls.includes(key)) out[key] = href(value);
      else if (isAttr(key)) out[key] = attrValue(value);
      else out[key] = textValue(value) || undefined;
    }
    return out;
  };
  const { fullPrecisionPriority, priority, news, ...rest } = item;
  return {
    ...rest,
    url: href(item.url),
    lastmod: iso(item.lastmod),
    expires: iso(item.expires),
    androidLink: item.androidLink && attrValue(item.androidLink),
    ampLink: item.ampLink && attrValue(item.ampLink),
    priority:
      priority === undefined || fullPrecisionPriority
        ? priority
        : Number(priority.toFixed(1)),
    img: (item.img ?? []).map((img) => strings(img, ['url'])),
    links: (item.links ?? []).map(({ lang, hreflang, url }) => ({
      lang: attrValue(lang || hreflang),
      url: href(url),
    })),
    video: (item.video ?? []).map((video) => ({
      ...strings(video),
      tag: (video.tag ?? []).map(textValue).filter(Boolean),
    })),
    news: news && {
      ...strings(news),
      publication: strings(news.publication),
    },
  };
}

/** Returns where two values first differ, or undefined if they're equal. */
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

// ------------------------------------------------------------- one attempt

class Violation extends Error {
  constructor(property, message) {
    super(message);
    this.property = property;
  }
}

/** Writes items, reads them back, and throws a Violation if that fails. */
async function roundTrip(lib, format, items, { options, mayReject } = {}) {
  let xml;
  try {
    xml = await format.write(lib, items, options);
  } catch (err) {
    // An error is always acceptable for an input that isn't clearly valid:
    // the caller finds out, and nothing wrong is published.
    if (mayReject) return;
    throw new Violation('read-back', `the writer failed: ${err.message}`);
  }
  try {
    assertWellFormed(xml);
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

// ---------------------------------------------------------------- inputs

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

// [element, field, values, fields that the writer needs beside it]. Values
// come first in the list if they're representative. `free` fields take any
// text, so they also get HOSTILE.
const free = (value) => [value, HOSTILE];
const FIELDS = [
  ['item', 'url', [`${PAGE}page`, ...URLS]],
  ['item', 'lastmod', W3C_DATES],
  [
    'item',
    'changefreq',
    ['daily', 'always', 'hourly', 'weekly', 'monthly', 'yearly', 'never'],
  ],
  ['item', 'priority', Array.from({ length: 101 }, (_, n) => n / 100)],
  [
    'item',
    'priority',
    Array.from({ length: 1001 }, (_, n) => n / 1000).concat(1e-7),
    { fullPrecisionPriority: true },
  ],
  ['item', 'expires', [W3C_DATES[2], ...W3C_DATES]],
  ['item', 'androidLink', free('android-app://com.example/https/a')],
  ['item', 'ampLink', free(`${PAGE}amp`)],
  ['img', 'url', [`${PAGE}j.jpg`, ...URLS]],
  ['img', 'caption', free('caption')],
  ['img', 'title', free('image title')],
  ['img', 'geoLocation', free('Limerick, Ireland')],
  ['img', 'license', free(`${PAGE}license`)],
  ['video', 'thumbnail_loc', free(`${PAGE}u.jpg`)],
  ['video', 'title', free('other title')],
  ['video', 'description', free('other description')],
  ['video', 'content_loc', free(`${PAGE}v.mp4`)],
  ['video', 'player_loc', free(`${PAGE}player`)],
  [
    'video',
    'player_loc:autoplay',
    free('ap=1&b=2'),
    { player_loc: `${PAGE}p` },
  ],
  ['video', 'player_loc:allow_embed', YES_NO, { player_loc: `${PAGE}p` }],
  ['video', 'duration', [600, ...Array(28801).keys()]],
  ['video', 'expiration_date', [W3C_DATES[2], ...W3C_DATES]],
  ['video', 'rating', [2.5, ...Array.from({ length: 501 }, (_, n) => n / 100)]],
  ['video', 'view_count', [7, 0, 1, 2 ** 31, 1e15, 2 ** 53, 1e20]],
  ['video', 'publication_date', [W3C_DATES[2], ...W3C_DATES]],
  ['video', 'category', free('Baking')],
  ['video', 'family_friendly', [...YES_NO, true, false]],
  [
    'video',
    'restriction',
    ['IE GB US CA', 'IE'],
    { 'restriction:relationship': 'allow' },
  ],
  ['video', 'restriction:relationship', ALLOW_DENY, { restriction: 'IE' }],
  ['video', 'gallery_loc', free(`${PAGE}gallery`)],
  [
    'video',
    'gallery_loc:title',
    free('Gallery'),
    { gallery_loc: `${PAGE}gallery` },
  ],
  ['video', 'price', free('1.99')],
  ['video', 'price:resolution', ['HD', 'hd', 'sd', 'SD'], { price: '1' }],
  ['video', 'price:currency', ['USD'], { price: '1' }],
  [
    'video',
    'price:type',
    ['rent', 'purchase', 'RENT', 'PURCHASE'],
    { price: '1' },
  ],
  ['video', 'requires_subscription', [...YES_NO, true, false]],
  ['video', 'uploader', free('GrillyMcGrillerson')],
  ['video', 'uploader:info', free(`${PAGE}users/g`), { uploader: 'u' }],
  ['video', 'platform', ['tv', 'web mobile tv']],
  ['video', 'platform:relationship', ALLOW_DENY, { platform: 'tv' }],
  ['video', 'live', [...YES_NO, true, false]],
  ['video', 'id', free('id-1')],
  ['video', 'tag', [['one', 'two'], [HOSTILE]]],
  ['link', 'lang', ['de', 'en-us', 'x-default', HOSTILE]],
  ['link', 'hreflang', ['fr', HOSTILE], { lang: undefined }],
  ['link', 'url', [`${PAGE}fr`, ...URLS]],
  ['news', 'access', ['Registration', 'Subscription']],
  ['news', 'genres', ['Blog', 'PressRelease, Blog']],
  ['news', 'publication_date', [W3C_DATES[2], ...W3C_DATES]],
  ['news', 'title', free('news title')],
  ['news', 'keywords', free('business, merger')],
  ['news', 'stock_tickers', ['NASDAQ:A', 'NASDAQ:A, NASDAQ:B']],
  ['news', 'publication.name', free('The Example Times')],
  ['news', 'publication.language', ['fr', 'zh-cn', 'zh-tw', 'deu']],
].map(([element, field, values, beside]) => ({
  element,
  field,
  name: `${element}.${field}${beside?.fullPrecisionPriority ? ' at full precision' : ''}`,
  values,
  beside,
}));
const fieldNamed = (name) => FIELDS.find((f) => f.name === name);

/** Adds one field to an item, in its last element or in a new one. */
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

// Every symbol that means something to an XML reader or to this library, plus
// one of each kind of character that a writer or parser could mishandle.
const SYMBOLS = [
  ...['&', '<', '>', '"', "'", '[', ']', '!', '-', '?', '/', '=', '#', ';'],
  ...[' ', '\t', '\n', '\r', '\u00A0', '\u0085', '\u2028', '\uFEFF'],
  ...['a', 'x', '3', 'é', '😀', '\uD83D', '\uDE00', '\u0001', '\uFFFE'],
  'amp;',
  'lt;',
];

/** Every string of `length` symbols. */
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
        // eslint-disable-next-line no-control-regex
        /[^\x20-\x7e]/g,
        (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
      )
    : show(s);

// ---------------------------------------------------------------- groups

/** Collects violations by key, and counts the inputs tried. */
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

/**
 * Tries many cases, `{ input, items }`, in batches. Runs the cases of a batch
 * one by one only if the batch fails.
 */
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
    // State leaked from one case to a later one. Drop cases from both ends
    // while the rest still fails, to find the two that matter.
    const failure = (list) =>
      run(list).then(
        () => undefined,
        (err) => err
      );
    let rest = batch;
    while (await failure(rest.slice(1))) rest = rest.slice(1);
    while (await failure(rest.slice(0, -1))) rest = rest.slice(0, -1);
    const input = `${rest[0].input}; followed by ${rest.at(-1).input}`;
    report.add(group, input, await failure(rest));
  }
}

/**
 * Tries every string with text on both sides, many per field, and reports only
 * strings that contain no shorter string that fails.
 */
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
    const known = list.filter((s) => !minimal.some((m) => s.includes(m)));
    if (known.length < list.length) {
      if (known.length) await test(known);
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
  // Strings at the start and end of a value meet the parser's trimming.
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
  // Every code point and every short string, as element text.
  text: (report, lib) =>
    tryStrings(report, lib, 'text', allStrings, (value) =>
      withField(fieldNamed('img.geoLocation'), value)
    ),

  // The same, as an attribute value.
  attribute: (report, lib) =>
    tryStrings(
      report,
      lib,
      'attribute',
      allStrings,
      (value) => withField(fieldNamed('video.uploader:info'), value),
      true
    ),

  // Every value listed for every field, alone in an item.
  async values(report, lib) {
    for (const f of FIELDS) {
      const cases = [...new Set(f.values)].map((value) => ({
        input: `${f.name} = ${show(value)}`,
        items: [withField(f, value)],
      }));
      await tryCases(report, lib, 'values', cases);
    }
    // Valid or not, the writer must either report these or write them so that
    // they can be read back.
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

  // Every ordered pair of fields: in one element, in neighboring elements, and
  // in neighboring items. Finds state that leaks while parsing.
  async fields(report, lib) {
    // A field that fails alone would fail in every pair, so it only counts in
    // the `values` group until it's fixed.
    const usable = [];
    for (const f of FIELDS) {
      try {
        await roundTrip(lib, SITEMAP, [withField(f, f.values[0])]);
        usable.push(f);
      } catch (err) {
        if (!(err instanceof Violation)) throw err;
        report.notes.push(`pairs with ${f.name}, which fails by itself`);
      }
    }
    const cases = [];
    for (const a of usable) {
      for (const b of usable) {
        const first = () => withField(a, a.values[0]);
        const add = (where, items) =>
          cases.push({ input: `${a.name}, then ${b.name} ${where}`, items });
        const value = b.values[0];
        add('in the same element', [addField(first(), b, value)]);
        add('in the next element', [addField(first(), b, value, true)]);
        add('in the next item', [first(), withField(b, value)]);
      }
    }
    await tryCases(report, lib, 'fields', cases);
  },

  // Each documented limit, and one past it.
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

  // Options that the caller controls and the writer puts in the file's head.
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
    // Every choice of namespaces, with an item that uses each extension.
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
          { items: [withField(f, f.values[0])], mayReject: false }
        );
      }
    }
  },

  // The sitemap index writer and parser.
  async index(report, lib) {
    const cases = [...new Set([...words(1), ...words(2)])].map((s) => ({
      input: `url containing ${printable(s)}`,
      items: [{ url: `${PAGE}a${s}b` }],
    }));
    const kept = [];
    for (const one of cases) {
      // A longer string only repeats what a shorter one already showed.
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

  // Every way to split a document in two, every fixed chunk size up to 64, and
  // every way to split a short document in three, as bytes and as strings.
  async chunks(report, lib) {
    const everyField = { url: PAGE };
    for (const f of FIELDS) {
      // One valid, non-ASCII value where the field allows it.
      const value = f.values.includes(HOSTILE) ? 'a & é 😀 b' : f.values[0];
      addField(everyField, f, value);
    }
    everyField.links[0].lang = 'en';
    const ours = await SITEMAP.write(lib, [everyField, { url: URLS[3] }]);

    // Syntax that other tools write and this library doesn't.
    const foreign = Buffer.from(
      `\uFEFF<?xml version='1.0' encoding='UTF-8'?>\r\n<!-- é -->\r\n<urlset xmlns='http://www.sitemaps.org/schemas/sitemap/0.9' xmlns:image='http://www.google.com/schemas/sitemap-image/1.1'>\r\n  <url><loc> https://example.com/?a=1&amp;b=<![CDATA[2&c]]>&#x3D;3 </loc><!-- x -->\r\n    <image:image><image:loc>https://example.com/é😀</image:loc><image:caption>a &#233;\r\n<![CDATA[ <b> ]] 😀 ]]> c</image:caption></image:image>\r\n  </url>\r\n</urlset>\r\n`
    );
    const short = Buffer.from(
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${PAGE}é&amp; <![CDATA[ 😀 ]]>\r\nb</loc></url></urlset>`
    );
    const index = Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${PAGE}é?a&amp;😀</loc><lastmod>2012-07-16</lastmod></sitemap></sitemapindex>`
    );
    const plain = { img: [], video: [], links: [] };
    const documents = [
      [
        'a sitemap with every field',
        SITEMAP,
        ours,
        // The other groups check this document's values, so here it only has
        // to read the same split as unsplit.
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
            // Splits of one document mostly fail for one reason, so the key
            // leaves out the position and the message has it.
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

// ------------------------------------------------------------------- run

const load = (dir) => import(pathToFileURL(path.join(dir, 'index.js')).href);

async function checkCode(lib) {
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
      // A finding that the unbroken code also has does not count as a catch.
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
