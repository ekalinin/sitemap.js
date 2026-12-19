// Type-only checks, enforced by `npm run test:typecheck`: a table passed to
// fieldRows() must not compile when it disagrees with the type that it lists.
import { fieldRows } from '../dist/lib/item-fields.js';
import { TagNames } from '../dist/lib/types.js';

interface Item {
  title: string;
  'title:lang'?: string;
  rating?: number;
}
const tag = TagNames['video:title'];
const readText = (text: string): string => text;
const attrs = { 'title:lang': readText };
const title = { tag, write: 'always', read: readText, attrs } as const;
const noToText = { tag, write: 'ifDefined', read: parseFloat } as const;
const rating = { ...noToText, toText: String };

fieldRows<Item>('video', { title, rating });

// @ts-expect-error a field has no row
fieldRows<Item>('video', { title });

// @ts-expect-error an attribute has no reader
fieldRows<Item>('video', { title: { ...title, attrs: {} }, rating });

// @ts-expect-error an attribute belongs to no field
fieldRows<Item & { 'titel:lang'?: string }>('video', { title, rating });

// @ts-expect-error a row is for a field that is not in the type
fieldRows<Item>('video', { title, rating, mood: title });

// @ts-expect-error a reader gives another type of value
fieldRows<Item>('video', { title, rating: { ...rating, read: readText } });

// @ts-expect-error an optional field is always written
fieldRows<Item>('video', { title, rating: { ...rating, write: 'always' } });

// @ts-expect-error a number has no toText, so it would become an empty tag
fieldRows<Item>('video', { title, rating: noToText });

// @ts-expect-error a number would lose 0
fieldRows<Item>('video', { title, rating: { ...rating, write: 'ifTruthy' } });
