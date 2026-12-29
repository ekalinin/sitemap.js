import { INVALID_XML_CHARS_REGEX, LIMITS } from '../constants.js';
import { parseAddress, type Problem } from './address.js';
import { isOldNews, parseDate } from './date.js';
import type { Issue } from './types.js';

/** Something to report about a value that is written, or about a part of it. */
export interface Note {
  effect: Exclude<Issue['effect'], 'entry-dropped'>;
  /** Where in the value, such as `.title` or `[1]`. Empty for the value itself. */
  path: string;
  message: string;
}
/** What a value becomes. A `Problem` leaves out all of it. */
export type Written = { xml: string; notes?: readonly Note[] } | Problem;
type Write = (value: unknown, hostname?: string) => Written;

interface Field {
  write: Write;
  required?: true;
  /** The field takes a list. More values than this get a warning. */
  most?: number;
}
type Values = Readonly<Record<string, unknown>>;

const warning = (message: string): readonly Note[] => [
  { effect: 'warning', path: '', message },
];

// Most text is ASCII without these four, and one test is faster than five replacements
const NEEDS_ESCAPING = /[^ -~]|[&<>"]/;

export const escapeXml = (text: string): string =>
  !NEEDS_ESCAPING.test(text)
    ? text
    : text
        .replace(INVALID_XML_CHARS_REGEX, '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');

const element =
  (tag: string) =>
  (body: string, attributes = ''): string =>
    `<${tag}${attributes}>${body}</${tag}>`;
const attribute =
  (name: string) =>
  (value: string): string =>
    ` ${name}="${value}"`;

// ---- single values. `wrap` puts one in its element or attribute ----

type Wrap = (body: string) => string;

const text =
  (wrap: Wrap, max = Infinity): Write =>
  (value) => {
    const body = typeof value === 'string' ? escapeXml(value) : '';
    if (typeof value !== 'string' || !body.trim()) {
      return { problem: 'must be text' };
    }
    // Counts an emoji as one character
    const isLong = value.length > max && [...value].length > max;
    return {
      xml: wrap(body),
      ...(isLong && { notes: warning(`is longer than ${max} characters`) }),
    };
  };

const address =
  (wrap: Wrap): Write =>
  (value, hostname) => {
    const url = parseAddress(value, hostname);
    return typeof url === 'string' ? { xml: wrap(escapeXml(url)) } : url;
  };

const date =
  (wrap: Wrap): Write =>
  (value) => {
    const parsed = parseDate(value);
    return typeof parsed === 'string' ? { xml: wrap(parsed) } : parsed;
  };

const newsDate =
  (wrap: Wrap): Write =>
  (value) => {
    const parsed = parseDate(value);
    if (typeof parsed !== 'string') return parsed;
    return {
      xml: wrap(parsed),
      ...(isOldNews(parsed) && {
        notes: warning('is over two days ago, and Google News ignores it'),
      }),
    };
  };

const DECIMALS = 20;
/** XML schemas don't allow 1e-7. */
const decimal = (value: number): string => {
  const digits = String(value);
  return digits.includes('e')
    ? value.toFixed(DECIMALS).replace(/\.?0+$/, '')
    : digits;
};

const number =
  (wrap: Wrap, min: number, max: number): Write =>
  (value) =>
    typeof value === 'number' && value >= min && value <= max
      ? { xml: wrap(decimal(value)) }
      : { problem: `must be a number from ${min} to ${max}` };

const integer = (wrap: Wrap, min: number, max: number): Write => {
  const write = number(wrap, min, max);
  return (value) =>
    Number.isInteger(value)
      ? write(value)
      : { problem: `must be a whole number from ${min} to ${max}` };
};

const flag =
  (wrap: Wrap): Write =>
  (value) =>
    typeof value === 'boolean'
      ? { xml: wrap(value ? 'yes' : 'no') }
      : { problem: 'must be true or false' };

const word =
  (wrap: Wrap, words: readonly string[]): Write =>
  (value) =>
    words.includes(value as string)
      ? { xml: wrap(value as string) }
      : { problem: `must be one of ${words.join(', ')}` };

const rule = (tag: string, item: RegExp, example: string): Write => {
  const wrap = element(tag);
  const relationship = attribute('relationship');
  return (value) => {
    const { allow, deny } = (value ?? {}) as Values;
    const list = allow ?? deny;
    const isUsable =
      Array.isArray(list) &&
      list.length > 0 &&
      (allow === undefined || deny === undefined) &&
      list.every((one) => typeof one === 'string' && item.test(one));
    return isUsable
      ? { xml: wrap(list.join(' '), relationship(allow ? 'allow' : 'deny')) }
      : { problem: `must be { allow: ${example} } or { deny: ${example} }` };
  };
};

// ---- objects ----

interface Shape {
  fields: Readonly<Record<string, Field>>;
  /** What v10 wrote and Google no longer reads, or what has another form now. */
  retired?: readonly string[];
}

/**
 * Writes the fields in the order of the table, which is the order in the XML
 * schema. `lost` says why a required field is unusable, so the object is too.
 */
function writer({ fields, retired = [] }: Shape) {
  const table = Object.entries(fields);
  return (
    given: object,
    hostname?: string
  ): { xml: string; notes: Note[]; lost?: Problem } => {
    const values = given as Values;
    let xml = '';
    const notes: Note[] = [];
    /** Returns the problem of a value that is left out. */
    const add = (value: unknown, write: Write, path: string) => {
      const written = write(value, hostname);
      if ('problem' in written) return written.problem;
      xml += written.xml;
      for (const note of written.notes ?? []) {
        notes.push({ ...note, path: path + note.path });
      }
      return undefined;
    };

    for (const [key, { write, required, most }] of table) {
      const value = values[key];
      if (value === undefined || value === null) {
        if (required) return { xml, notes, lost: { problem: `has no ${key}` } };
        continue;
      }
      const isList = most !== undefined;
      const list: readonly unknown[] =
        isList && Array.isArray(value) ? value : [value];
      for (const [i, one] of list.entries()) {
        const path = isList ? `.${key}[${i}]` : `.${key}`;
        const problem = add(one, write, path);
        if (problem === undefined) continue;
        if (required) {
          const lost = { problem: `has no usable ${key}. It ${problem}` };
          return { xml, notes, lost };
        }
        notes.push({ effect: 'value-dropped', path, message: problem });
      }
      if (isList && list.length > most) {
        notes.push({
          effect: 'warning',
          path: `.${key}`,
          message: `has more than ${most} values`,
        });
      }
    }
    for (const key of retired) {
      if (values[key] === undefined || values[key] === null) continue;
      notes.push({
        effect: 'unsupported',
        path: `.${key}`,
        message: 'is no longer supported',
      });
    }
    return { xml, notes };
  };
}

function object(shape: Shape, wrap: Wrap): Write {
  const write = writer(shape);
  return (value, hostname) => {
    if (typeof value !== 'object' || value === null) {
      return { problem: 'must be an object' };
    }
    const { xml, notes, lost } = write(value, hostname);
    return lost ?? { xml: wrap(xml), notes };
  };
}

// ---- the table ----

const required = (write: Write): Field => ({ write, required: true });
const optional = (write: Write): Field => ({ write });
const many = (write: Write, most = Infinity): Field => ({ write, most });

const uploaderInfo = address(attribute('info'));
const uploaderName = text((body) => body);
const uploader: Write = (value, hostname) => {
  const { name, info } = (
    typeof value === 'string' ? { name: value } : (value ?? {})
  ) as Values;
  const body = uploaderName(name);
  if ('problem' in body) return { problem: 'has no usable name' };
  const wrap = element('video:uploader');
  if (info === undefined || info === null) return { xml: wrap(body.xml) };
  const extra = uploaderInfo(info, hostname);
  if ('xml' in extra) return { xml: wrap(body.xml, extra.xml) };
  return {
    xml: wrap(body.xml),
    notes: [{ effect: 'value-dropped', path: '.info', message: extra.problem }],
  };
};

const videoShape: Shape = {
  fields: {
    thumbnail_loc: required(address(element('video:thumbnail_loc'))),
    title: required(
      text(element('video:title'), LIMITS.MAX_VIDEO_TITLE_LENGTH)
    ),
    description: required(
      text(element('video:description'), LIMITS.MAX_VIDEO_DESCRIPTION_LENGTH)
    ),
    content_loc: optional(address(element('video:content_loc'))),
    player_loc: optional(address(element('video:player_loc'))),
    duration: optional(
      integer(element('video:duration'), 1, LIMITS.MAX_VIDEO_DURATION)
    ),
    expiration_date: optional(date(element('video:expiration_date'))),
    rating: optional(
      number(
        element('video:rating'),
        LIMITS.MIN_VIDEO_RATING,
        LIMITS.MAX_VIDEO_RATING
      )
    ),
    view_count: optional(
      integer(
        element('video:view_count'),
        LIMITS.MIN_VIDEO_VIEW_COUNT,
        Number.MAX_SAFE_INTEGER
      )
    ),
    publication_date: optional(date(element('video:publication_date'))),
    tag: many(text(element('video:tag')), LIMITS.MAX_TAGS_PER_VIDEO),
    family_friendly: optional(flag(element('video:family_friendly'))),
    restriction: optional(
      rule('video:restriction', /^[A-Z]{2}$/, "['DE', 'FR']")
    ),
    requires_subscription: optional(
      flag(element('video:requires_subscription'))
    ),
    uploader: optional(uploader),
    platform: optional(
      rule('video:platform', /^(?:web|mobile|tv)$/, "['web', 'tv']")
    ),
    live: optional(flag(element('video:live'))),
  },
  retired: [
    'player_loc:autoplay',
    'player_loc:allow_embed',
    'category',
    'restriction:relationship',
    'gallery_loc',
    'gallery_loc:title',
    'price',
    'price:resolution',
    'price:currency',
    'price:type',
    'uploader:info',
    'platform:relationship',
    'id',
  ],
};
const writeVideo = object(videoShape, element('video:video'));
const video: Write = (value, hostname) => {
  const written = writeVideo(value, hostname);
  if (
    'problem' in written ||
    /<video:(?:content|player)_loc>/.test(written.xml)
  ) {
    return written;
  }
  const missing = warning('has no content_loc or player_loc. Google needs one');
  return { ...written, notes: [...(written.notes ?? []), ...missing] };
};

const writeImage = object(
  {
    fields: { url: required(address(element('image:loc'))) },
    retired: ['caption', 'geoLocation', 'title', 'license'],
  },
  element('image:image')
);
const image: Write = (value, hostname) =>
  writeImage(typeof value === 'string' ? { url: value } : value, hostname);

const writeLink = object(
  {
    fields: {
      lang: optional(text(attribute('hreflang'))),
      media: optional(text(attribute('media'))),
      url: required(address(attribute('href'))),
    },
  },
  (attributes) => `<xhtml:link rel="alternate"${attributes}/>`
);
const link: Write = (value, hostname) => {
  const written = writeLink(value, hostname);
  return 'problem' in written || / (?:hreflang|media)="/.test(written.xml)
    ? written
    : { problem: 'has no usable lang or media' };
};

const news = object(
  {
    fields: {
      publication: required(
        object(
          {
            fields: {
              name: required(text(element('news:name'))),
              language: required(text(element('news:language'))),
            },
          },
          element('news:publication')
        )
      ),
      publication_date: required(newsDate(element('news:publication_date'))),
      title: required(text(element('news:title'))),
    },
    retired: ['access', 'genres', 'keywords', 'stock_tickers'],
  },
  element('news:news')
);

const CHANGE_FREQUENCIES = [
  'always',
  'hourly',
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'never',
];
const lastmod = optional(date(element('lastmod')));

/** Everything in a page but its `url`. */
export const writePage = writer({
  fields: {
    lastmod,
    changefreq: optional(word(element('changefreq'), CHANGE_FREQUENCIES)),
    priority: optional(
      number(element('priority'), LIMITS.MIN_PRIORITY, LIMITS.MAX_PRIORITY)
    ),
    img: many(image, LIMITS.MAX_IMAGES_PER_URL),
    video: many(video),
    news: optional(news),
    links: many(link),
  },
  retired: ['expires', 'androidLink', 'ampLink', 'lastmodISO', 'lastmodfile'],
});

/** Everything in an entry of an index but its `url`. */
export const writeRef = writer({ fields: { lastmod } });
