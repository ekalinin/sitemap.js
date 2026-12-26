import {
  type EnumYesNo,
  type Img,
  type NewsItem,
  type VideoItem,
  TagNames,
  type TextCounts,
} from './types.js';
import { LIMITS } from './constants.js';
import { ctag, otag } from './sitemap-xml.js';
import {
  characterCount,
  isAllowDeny,
  isPriceType,
  isResolution,
  isValidISODate,
  isValidVideoDuration,
  isValidVideoRating,
  isValidVideoViewCount,
  isValidYesNo,
} from './validation.js';

type AttrKey<T, K extends keyof T> = Extract<
  keyof T,
  `${K & string}:${string}`
>;
type ElementKey<T> = Exclude<keyof T, AttrKey<T, keyof T>>;

type Read<V> = (
  text: string,
  warn: (message: string) => void,
  current?: V,
  counts?: TextCounts
) => V | undefined;

type Field<T, K extends ElementKey<T>> = {
  tag: TagNames;
  write: T[K] extends string[]
    ? 'each'
    : undefined extends T[K]
      ? T[K] extends number | undefined
        ? 'ifTruthyOrZero' | 'ifDefined'
        : 'ifTruthy' | 'ifTruthyOrHasAttr' | 'ifDefined'
      : 'always';
  read: Read<NonNullable<T[K]>>;
  writeOnlyAttrs?: Record<string, string>;
} & (T[K] extends string | string[] | undefined
  ? unknown
  : { toText: (value: NonNullable<T[K]>) => string }) &
  ([AttrKey<T, K>] extends [never]
    ? unknown
    : {
        attrs: { [A in AttrKey<T, K>]-?: Read<NonNullable<T[A]>> };
      });

type AnyField = Omit<FieldRow, 'part' | 'key' | 'attrs' | 'open' | 'close'> & {
  attrs?: Record<string, Read<unknown>>;
};

interface FieldRow {
  part: 'video' | 'image' | 'news' | 'publication';
  key: string;
  tag: TagNames;
  write:
    | 'always'
    | 'ifTruthy'
    | 'ifTruthyOrZero'
    | 'ifTruthyOrHasAttr'
    | 'ifDefined'
    | 'each';
  read: Read<unknown>;
  toText?: (value: unknown) => string;
  writeOnlyAttrs?: Record<string, string>;
  attrs?: { key: string; name: string; read: Read<unknown> }[];
  open: string;
  close: string;
}

export function fieldRows<T>(
  part: FieldRow['part'],
  table: { [K in ElementKey<T>]-?: Field<T, K> }
): FieldRow[] {
  return Object.entries(table as Record<string, AnyField>).map(
    ([key, field]) => ({
      part,
      key,
      tag: field.tag,
      write: field.write,
      read: field.read,
      toText: field.toText,
      writeOnlyAttrs: field.writeOnlyAttrs,
      attrs:
        field.attrs &&
        Object.entries(field.attrs).map(([attrKey, read]) => ({
          key: attrKey,
          name: attrKey.slice(key.length + 1),
          read,
        })),
      open: otag(field.tag),
      close: ctag(field.tag),
    })
  );
}

const anyText = (text: string): string => text;

const textUpTo =
  (
    max: number,
    label: string,
    overLimit: 'drop' | 'cut' = 'drop'
  ): Read<string> =>
  (text, warn, current = '', counts = new Map()) => {
    if (current.length + text.length <= max) {
      return current + text;
    }
    let counted = counts.get(label);
    if (counted?.text !== current) {
      counted = { text: current, characters: characterCount(current) };
      counts.set(label, counted);
    }
    const characters = counted.characters + characterCount(text);
    if (characters <= max) {
      counted.text = current + text;
      counted.characters = characters;
      return counted.text;
    }
    warn(`${label} exceeds max length of ${max}`);
    return overLimit === 'cut' && !current
      ? [...text].slice(0, max).join('')
      : undefined;
  };

const isoDate =
  (label: string): Read<string> =>
  (text, warn) => {
    if (isValidISODate(text)) {
      return text;
    }
    warn(`Invalid ${label} format "${text}" - expected ISO 8601 format`);
  };

const yesNo =
  (label: string): Read<EnumYesNo> =>
  (text, warn) => {
    const value = text.trim();
    if (isValidYesNo(value)) {
      return value;
    }
    warn(`Invalid ${label} "${value}" - expected yes or no`);
  };

const integer = (text: string): number => parseInt(text, 10);
const number =
  (
    parse: (text: string) => number,
    isValid: (value: number) => boolean,
    label: string,
    expected: string
  ): Read<number> =>
  (text, warn) => {
    const value = parse(text);
    if (isValid(value)) {
      return value;
    }
    warn(`Invalid ${label} "${text}" - must be ${expected}`);
  };

const allowedOrUnhandled =
  <V extends string>(isAllowed: (text: string) => text is V) =>
  (text: string): V | undefined =>
    isAllowed(text) ? text : undefined;

export const VIDEO_FIELDS = fieldRows<VideoItem>('video', {
  thumbnail_loc: {
    tag: TagNames['video:thumbnail_loc'],
    write: 'always',
    read: anyText,
  },
  title: {
    tag: TagNames['video:title'],
    write: 'always',
    read: textUpTo(LIMITS.MAX_VIDEO_TITLE_LENGTH, 'video title'),
  },
  description: {
    tag: TagNames['video:description'],
    write: 'always',
    read: textUpTo(LIMITS.MAX_VIDEO_DESCRIPTION_LENGTH, 'video description'),
  },
  content_loc: {
    tag: TagNames['video:content_loc'],
    write: 'ifTruthy',
    read: anyText,
  },
  player_loc: {
    tag: TagNames['video:player_loc'],
    write: 'ifTruthy',
    read: anyText,
    attrs: {
      'player_loc:autoplay': anyText,
      'player_loc:allow_embed': yesNo('video allow_embed'),
    },
  },
  duration: {
    tag: TagNames['video:duration'],
    write: 'ifTruthyOrZero',
    toText: (duration) => duration.toString(),
    read: number(
      integer,
      isValidVideoDuration,
      'video duration',
      `between ${LIMITS.MIN_VIDEO_DURATION} and ${LIMITS.MAX_VIDEO_DURATION} seconds`
    ),
  },
  expiration_date: {
    tag: TagNames['video:expiration_date'],
    write: 'ifTruthy',
    read: isoDate('video expiration_date'),
  },
  rating: {
    tag: TagNames['video:rating'],
    write: 'ifDefined',
    toText: (rating) => rating.toString(),
    read: number(
      parseFloat,
      isValidVideoRating,
      'video rating',
      `between ${LIMITS.MIN_VIDEO_RATING} and ${LIMITS.MAX_VIDEO_RATING}`
    ),
  },
  view_count: {
    tag: TagNames['video:view_count'],
    write: 'ifDefined',
    toText: String,
    read: number(
      integer,
      isValidVideoViewCount,
      'video view_count',
      'a positive integer'
    ),
  },
  publication_date: {
    tag: TagNames['video:publication_date'],
    write: 'ifTruthy',
    read: isoDate('video publication_date'),
  },
  tag: {
    tag: TagNames['video:tag'],
    write: 'each',
    read: (text, warn, tags = []) => {
      if (tags.length < LIMITS.MAX_TAGS_PER_VIDEO) {
        tags.push(text);
      } else {
        warn(`video has too many tags (max ${LIMITS.MAX_TAGS_PER_VIDEO})`);
      }
      return tags;
    },
  },
  category: {
    tag: TagNames['video:category'],
    write: 'ifTruthy',
    read: anyText,
  },
  family_friendly: {
    tag: TagNames['video:family_friendly'],
    write: 'ifTruthy',
    read: yesNo('video family_friendly'),
  },
  restriction: {
    tag: TagNames['video:restriction'],
    write: 'ifTruthyOrHasAttr',
    read: anyText,
    attrs: { 'restriction:relationship': allowedOrUnhandled(isAllowDeny) },
  },
  gallery_loc: {
    tag: TagNames['video:gallery_loc'],
    write: 'ifTruthy',
    read: anyText,
    attrs: { 'gallery_loc:title': anyText },
  },
  price: {
    tag: TagNames['video:price'],
    write: 'ifTruthyOrHasAttr',
    read: anyText,
    attrs: {
      'price:resolution': allowedOrUnhandled(isResolution),
      'price:currency': anyText,
      'price:type': allowedOrUnhandled(isPriceType),
    },
  },
  requires_subscription: {
    tag: TagNames['video:requires_subscription'],
    write: 'ifTruthy',
    read: yesNo('video requires_subscription'),
  },
  uploader: {
    tag: TagNames['video:uploader'],
    write: 'ifTruthy',
    read: anyText,
    attrs: { 'uploader:info': anyText },
  },
  platform: {
    tag: TagNames['video:platform'],
    write: 'ifTruthyOrHasAttr',
    read: anyText,
    attrs: { 'platform:relationship': allowedOrUnhandled(isAllowDeny) },
  },
  live: {
    tag: TagNames['video:live'],
    write: 'ifTruthy',
    read: yesNo('video live'),
  },
  id: {
    tag: TagNames['video:id'],
    write: 'ifTruthy',
    writeOnlyAttrs: { type: 'url' },
    read: anyText,
  },
});

export const IMAGE_FIELDS = fieldRows<Img>('image', {
  url: {
    tag: TagNames['image:loc'],
    write: 'always',
    read: anyText,
  },
  caption: {
    tag: TagNames['image:caption'],
    write: 'ifTruthy',
    read: textUpTo(LIMITS.MAX_IMAGE_CAPTION_LENGTH, 'image caption', 'cut'),
  },
  geoLocation: {
    tag: TagNames['image:geo_location'],
    write: 'ifTruthy',
    read: anyText,
  },
  title: {
    tag: TagNames['image:title'],
    write: 'ifTruthy',
    read: textUpTo(LIMITS.MAX_IMAGE_TITLE_LENGTH, 'image title', 'cut'),
  },
  license: {
    tag: TagNames['image:license'],
    write: 'ifTruthy',
    read: anyText,
  },
});

export const PUBLICATION_FIELDS = fieldRows<NewsItem['publication']>(
  'publication',
  {
    name: {
      tag: TagNames['news:name'],
      write: 'always',
      read: textUpTo(LIMITS.MAX_NEWS_NAME_LENGTH, 'news name'),
    },
    language: {
      tag: TagNames['news:language'],
      write: 'always',
      read: anyText,
    },
  }
);

export const NEWS_FIELDS = fieldRows<Omit<NewsItem, 'publication'>>('news', {
  access: {
    tag: TagNames['news:access'],
    write: 'ifTruthy',
    read: (text, warn) => {
      if (text === 'Registration' || text === 'Subscription') {
        return text;
      }
      warn(
        `Invalid news:access value "${text}" - must be "Registration" or "Subscription"`
      );
    },
  },
  genres: {
    tag: TagNames['news:genres'],
    write: 'ifTruthy',
    read: anyText,
  },
  publication_date: {
    tag: TagNames['news:publication_date'],
    write: 'always',
    read: isoDate('news publication_date'),
  },
  title: {
    tag: TagNames['news:title'],
    write: 'always',
    read: textUpTo(LIMITS.MAX_NEWS_TITLE_LENGTH, 'news title'),
  },
  keywords: {
    tag: TagNames['news:keywords'],
    write: 'ifTruthy',
    read: anyText,
  },
  stock_tickers: {
    tag: TagNames['news:stock_tickers'],
    write: 'ifTruthy',
    read: anyText,
  },
});
