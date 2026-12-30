import {
  INVALID_XML_CHARS_REGEX,
  LIMITS,
  NAMESPACE_PREFIXES,
} from '../constants.js';
import { parseAddress, type Problem } from './address.js';
import { isOldNews, parseDate } from './date.js';
import type { Issue } from './types.js';

export type NamespacePrefix = (typeof NAMESPACE_PREFIXES)[number];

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

type Attributes = Readonly<Record<string, string>>;
/** The value of an element, or why there is none. */
export type Outcome =
  { value: unknown } | (Problem & { effect?: 'unsupported' });
type Read = (text: string, attributes: Attributes) => Outcome;

interface Occurrence {
  required?: true;
  /** The field takes a list. More values than this get a warning. */
  most?: number;
}
interface WriteField extends Occurrence {
  tag?: string;
  write: Write;
}
/** What to read from an element: a value, or an object with fields of its own. */
type Content = { read: Read } | { fields: Fields };
export type ReadField = Occurrence &
  Content & {
    tag: string;
    /** The attributes that `read` takes. */
    attributes?: readonly string[];
  };
type Field = WriteField & ReadField;
export type Fields = Readonly<Record<string, ReadField>>;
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
  fields: Readonly<Record<string, WriteField>>;
  /** What v10 wrote and Google no longer reads, or what has another form now. */
  retired?: readonly Retired[];
}
/** A field, or a field and what replaces it. */
type Retired = string | readonly [field: string, replacement: string];

interface WrittenFields {
  xml: string;
  notes: Note[];
  /** The namespaces of the elements in `xml`. */
  prefixes: readonly NamespacePrefix[];
  lost?: Problem;
}
const NO_PREFIXES: readonly NamespacePrefix[] = [];

/**
 * Writes the fields in the order of the table, which is the order in the XML
 * schema. `lost` says why a required field is unusable, so the object is too.
 */
function writer({ fields, retired = [] }: Shape) {
  const table = Object.entries(fields).map(([key, field]) => ({
    key,
    ...field,
    prefix: NAMESPACE_PREFIXES.find((name) =>
      field.tag?.startsWith(`${name}:`)
    ),
  }));
  return (given: object, hostname?: string): WrittenFields => {
    const values = given as Values;
    let xml = '';
    const notes: Note[] = [];
    let prefixes = NO_PREFIXES;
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

    for (const { key, write, required, most, prefix } of table) {
      const value = values[key];
      if (value === undefined || value === null) {
        if (required) {
          return { xml, notes, prefixes, lost: { problem: `has no ${key}` } };
        }
        continue;
      }
      const isList = most !== undefined;
      const list: readonly unknown[] =
        isList && Array.isArray(value) ? value : [value];
      const before = xml.length;
      for (const [i, one] of list.entries()) {
        const path = isList ? `.${key}[${i}]` : `.${key}`;
        const problem = add(one, write, path);
        if (problem === undefined) continue;
        if (required) {
          const lost = { problem: `has no usable ${key}. It ${problem}` };
          return { xml, notes, prefixes, lost };
        }
        notes.push({ effect: 'value-dropped', path, message: problem });
      }
      const isNew = prefix !== undefined && !prefixes.includes(prefix);
      if (isNew && xml.length > before) {
        prefixes = [...prefixes, prefix];
      }
      if (isList && list.length > most) {
        notes.push({
          effect: 'warning',
          path: `.${key}`,
          message: `has more than ${most} values`,
        });
      }
    }
    for (const field of retired) {
      const [key, replacement] = typeof field === 'string' ? [field] : field;
      if (values[key] === undefined || values[key] === null) continue;
      notes.push({
        effect: 'unsupported',
        path: `.${key}`,
        message: `is no longer supported${replacement ? `. Use ${replacement}` : ''}`,
      });
    }
    return { xml, notes, prefixes };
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

// ---- one element each: how to write it, and how to read it ----

/** Keeps a value only if it can be written back. */
const checked =
  (
    write: Write,
    parse: (text: string, attributes: Attributes) => unknown = (body) => body
  ): Read =>
  (body, attributes) => {
    const value = parse(body, attributes);
    const written = write(value);
    return 'problem' in written ? written : { value };
  };

const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const parseNumber = (body: string): number =>
  DECIMAL.test(body) ? Number(body) : NaN;

type Element = Field & { read: Read };

const textIn = (tag: string, max?: number): Element => {
  const write = text(element(tag), max);
  // Not checked(), because escaping a long text only to check it takes time
  const read: Read = (value) =>
    value ? { value } : { problem: 'must be text' };
  return { tag, write, read };
};
/** Writing checks the address, because only that knows the hostname. */
const addressIn = (tag: string): Element => ({
  tag,
  write: address(element(tag)),
  read: (value) => (value ? { value } : { problem: 'is empty' }),
});
const dateIn = (tag: string, kind = date): Element => {
  const write = kind(element(tag));
  return { tag, write, read: checked(write) };
};
const numberIn = (
  tag: string,
  min: number,
  max: number,
  kind = number
): Element => {
  const write = kind(element(tag), min, max);
  return { tag, write, read: checked(write, parseNumber) };
};
const wordIn = (tag: string, words: readonly string[]): Element => {
  const write = word(element(tag), words);
  return { tag, write, read: checked(write) };
};
const flagIn = (tag: string): Element => ({
  tag,
  write: flag(element(tag)),
  read: (body) => {
    const answer = body.toLowerCase();
    return answer === 'yes' || answer === 'no'
      ? { value: answer === 'yes' }
      : { problem: 'must be yes or no' };
  },
});
const ruleIn = (tag: string, item: RegExp, example: string): Element => {
  const write = rule(tag, item, example);
  return {
    tag,
    attributes: ['relationship'],
    write,
    read: checked(write, (body, { relationship }) => ({
      [relationship]: body.split(/\s+/),
    })),
  };
};

const required = <T extends object>(field: T): T & { required: true } => ({
  ...field,
  required: true,
});
const many = <T extends object>(
  field: T,
  most = Infinity
): T & { most: number } => ({ ...field, most });

// ---- the table ----

const uploaderInfo = address(attribute('info'));
const uploaderName = text((body) => body);
const writeUploader: Write = (value, hostname) => {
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
const uploader: Field = {
  tag: 'video:uploader',
  attributes: ['info'],
  write: writeUploader,
  read: checked(writeUploader, (name, { info }) => ({
    name,
    ...(info && { info }),
  })),
};

const videoFields = {
  thumbnail_loc: required(addressIn('video:thumbnail_loc')),
  title: required(textIn('video:title', LIMITS.MAX_VIDEO_TITLE_LENGTH)),
  description: required(
    textIn('video:description', LIMITS.MAX_VIDEO_DESCRIPTION_LENGTH)
  ),
  content_loc: addressIn('video:content_loc'),
  player_loc: addressIn('video:player_loc'),
  duration: numberIn('video:duration', 1, LIMITS.MAX_VIDEO_DURATION, integer),
  expiration_date: dateIn('video:expiration_date'),
  rating: numberIn(
    'video:rating',
    LIMITS.MIN_VIDEO_RATING,
    LIMITS.MAX_VIDEO_RATING
  ),
  view_count: numberIn(
    'video:view_count',
    LIMITS.MIN_VIDEO_VIEW_COUNT,
    Number.MAX_SAFE_INTEGER,
    integer
  ),
  publication_date: dateIn('video:publication_date'),
  tag: many(textIn('video:tag'), LIMITS.MAX_TAGS_PER_VIDEO),
  family_friendly: flagIn('video:family_friendly'),
  restriction: ruleIn('video:restriction', /^[A-Z]{2}$/, "['DE', 'FR']"),
  requires_subscription: flagIn('video:requires_subscription'),
  uploader,
  platform: ruleIn('video:platform', /^(?:web|mobile|tv)$/, "['web', 'tv']"),
  live: flagIn('video:live'),
};
const writeVideo = object(
  {
    fields: videoFields,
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
      ['uploader:info', 'uploader: { name, info }'],
      'platform:relationship',
      'id',
    ],
  },
  element('video:video')
);
const video: Field = {
  tag: 'video:video',
  fields: videoFields,
  write: (value, hostname) => {
    const written = writeVideo(value, hostname);
    if (
      'problem' in written ||
      /<video:(?:content|player)_loc>/.test(written.xml)
    ) {
      return written;
    }
    const missing = warning(
      'has no content_loc or player_loc. Google needs one'
    );
    return { ...written, notes: [...(written.notes ?? []), ...missing] };
  },
};

const imageFields = { url: required(addressIn('image:loc')) };
const writeImage = object(
  {
    fields: imageFields,
    retired: ['caption', 'geoLocation', 'title', 'license'],
  },
  element('image:image')
);
const image: Field = {
  tag: 'image:image',
  fields: imageFields,
  write: (value, hostname) =>
    writeImage(typeof value === 'string' ? { url: value } : value, hostname),
};

const writeLink = object(
  {
    fields: {
      lang: { write: text(attribute('hreflang')) },
      media: { write: text(attribute('media')) },
      url: required({ write: address(attribute('href')) }),
    },
  },
  (attributes) => `<xhtml:link rel="alternate"${attributes}/>`
);
const link: Field = {
  tag: 'xhtml:link',
  attributes: ['rel', 'hreflang', 'media', 'href'],
  write: (value, hostname) => {
    const written = writeLink(value, hostname);
    if ('problem' in written || / (?:hreflang|media)="/.test(written.xml)) {
      return written;
    }
    const { hreflang } = value as Values;
    return {
      problem: `has no usable lang or media${hreflang === undefined ? '' : '. Use lang, not hreflang'}`,
    };
  },
  read: (_body, { rel, hreflang, media, href }) => {
    if (rel?.trim().toLowerCase() !== 'alternate' || !(hreflang || media)) {
      return {
        problem: 'is not an alternate with a hreflang or media',
        effect: 'unsupported',
      };
    }
    if (!href) return { problem: 'has no href' };
    return {
      value: {
        ...(hreflang && { lang: hreflang }),
        ...(media && { media }),
        url: href,
      },
    };
  },
};

const objectIn = (
  tag: string,
  fields: Readonly<Record<string, Field>>,
  retired?: readonly Retired[]
): Field => ({
  tag,
  fields,
  write: object({ fields, ...(retired && { retired }) }, element(tag)),
});
const news = objectIn(
  'news:news',
  {
    publication: required(
      objectIn('news:publication', {
        name: required(textIn('news:name')),
        language: required(textIn('news:language')),
      })
    ),
    publication_date: required(dateIn('news:publication_date', newsDate)),
    title: required(textIn('news:title')),
  },
  ['access', 'genres', 'keywords', 'stock_tickers']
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
const url = required(addressIn('loc'));
const lastmod = dateIn('lastmod');
const rest = {
  lastmod,
  changefreq: wordIn('changefreq', CHANGE_FREQUENCIES),
  priority: numberIn('priority', LIMITS.MIN_PRIORITY, LIMITS.MAX_PRIORITY),
  img: many(image, LIMITS.MAX_IMAGES_PER_URL),
  video: many(video),
  news,
  links: many(link),
};

export const PAGE: Fields = { url, ...rest };
export const REF: Fields = { url, lastmod };

/** Everything in a page but its `url`. */
export const writePage = writer({
  fields: rest,
  retired: [
    'expires',
    'androidLink',
    'ampLink',
    ['lastmodISO', 'lastmod'],
    ['lastmodfile', 'lastmod, with the mtime of the file'],
  ],
});

/** Everything in an entry of an index but its `url`. */
export const writeRef = writer({ fields: { lastmod } });
