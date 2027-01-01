import { SAXParser, type QualifiedTag } from 'sax';
import {
  LIMITS,
  PREFIX_BY_NAMESPACE_URI,
  SITEMAP_NAMESPACE_URI,
} from '../constants.js';
import {
  PAGE,
  REF,
  type Fields,
  type Note,
  type Outcome,
  type ReadField,
} from './fields.js';
import type { Issue } from './types.js';

/** What to do with one element. Made once from the field table, because this runs for every tag. */
interface Rule {
  key: string;
  isList: boolean;
  isRequired: boolean;
  attributes: readonly string[];
  /** For an element with a value of its own. */
  read?: (
    text: string,
    attributes: Readonly<Record<string, string>>
  ) => Outcome;
  /** For an object, by the usual name of the element. */
  children?: ReadonlyMap<string, Rule>;
  /** The prefix that the children share with this element, such as `video:`. */
  prefix: string;
}

function ruleFor(key: string, field: ReadField): Rule {
  return {
    key,
    isList: field.most !== undefined,
    isRequired: field.required === true,
    attributes: field.attributes ?? [],
    prefix: field.tag.slice(0, field.tag.indexOf(':') + 1),
    ...('read' in field
      ? { read: field.read }
      : { children: childrenOf(field.fields) }),
  };
}
function childrenOf(fields: Fields): ReadonlyMap<string, Rule> {
  return new Map(
    Object.entries(fields).map(([key, field]) => [
      field.tag,
      ruleFor(key, field),
    ])
  );
}

export type Root = 'urlset' | 'sitemapindex';
const ENTRIES: Record<Root, { tag: string; rule: Rule }> = {
  urlset: { tag: 'url', rule: ruleFor('', { tag: 'url', fields: PAGE }) },
  sitemapindex: {
    tag: 'sitemap',
    rule: ruleFor('', { tag: 'sitemap', fields: REF }),
  },
};
const OTHER_READER: Record<Root, string> = {
  urlset: 'This is a sitemap, not an index. Use readSitemap()',
  sitemapindex: 'This is an index, not a sitemap. Use readIndex() or readSet()',
};

/** What the parser found: an entry with its problems, or a problem outside the entries. */
export interface Found {
  line: number;
  entry?: unknown;
  issues: readonly Issue[];
}

/** An element that is open. */
interface Frame {
  rule: Rule;
  attributes: Record<string, string>;
  text: string;
  isTooLong: boolean;
  values: Record<string, unknown>;
  /** How many elements there were for the key of a list, also unusable ones. */
  counts: Map<string, number> | undefined;
  /** Why a required field is unusable. */
  lost: Map<string, string> | undefined;
  notes: Note[] | undefined;
}

const NONE = {};
const NO_ISSUES: readonly Issue[] = [];

/** The name with the usual prefix of its namespace, or `undefined` in another namespace. */
function knownName({ name, prefix, local, uri }: QualifiedTag) {
  if (!uri) return name;
  const usual = PREFIX_BY_NAMESPACE_URI.get(uri);
  // sax drops the end of a name that has two colons, so <s:loc:x> has local "loc"
  const length = prefix ? prefix.length + 1 + local.length : local.length;
  if (usual === undefined || name.length !== length) return undefined;
  return usual ? usual + local : local;
}

const isRoot = (name = ''): name is Root => Object.hasOwn(ENTRIES, name);

function open(rule: Rule): Frame {
  const { children } = rule;
  const values: Record<string, unknown> = children ? {} : NONE;
  if (children) {
    for (const { key, isList } of children.values()) {
      if (isList) values[key] = [];
    }
  }
  return {
    rule,
    attributes: NONE,
    text: '',
    isTooLong: false,
    values,
    counts: undefined,
    lost: undefined,
    notes: undefined,
  };
}

const note = (frame: Frame, one: Note): void => {
  (frame.notes ??= []).push(one);
};

function outcomeOf(frame: Frame): Outcome {
  const { rule, values, lost } = frame;
  if (rule.read) {
    return frame.isTooLong
      ? {
          problem: `is longer than ${LIMITS.MAX_PARSER_CHAR_DATA_LENGTH} characters`,
        }
      : rule.read(frame.text.trim(), frame.attributes);
  }
  for (const { key, isRequired } of rule.children?.values() ?? []) {
    if (!isRequired || key in values) continue;
    const reason = lost?.get(key);
    return {
      problem:
        reason === undefined
          ? `has no ${key}`
          : `has no usable ${key}. It ${reason}`,
    };
  }
  return { value: values };
}

/** Puts what an element gave into the object around it. */
function settle(parent: Frame, frame: Frame): void {
  const { key, isList, isRequired } = frame.rule;
  const { values } = parent;
  let index = 0;
  if (isList) {
    parent.counts ??= new Map();
    index = parent.counts.get(key) ?? 0;
    parent.counts.set(key, index + 1);
  }
  const isRepeated = !isList && key in values;
  const outcome: Outcome = isRepeated
    ? { problem: 'is there more than once. Only the first one counts' }
    : outcomeOf(frame);

  if ('problem' in outcome) {
    const { effect = 'value-dropped', problem } = outcome;
    if (isRequired && !isRepeated) {
      (parent.lost ??= new Map()).set(key, problem);
    } else {
      const path = isList ? `.${key}[${index}]` : `.${key}`;
      note(parent, { effect, path, message: problem });
    }
    return;
  }
  if (isList) (values[key] as unknown[]).push(outcome.value);
  else values[key] = outcome.value;
  for (const one of frame.notes ?? []) {
    const path = isList ? `.${key}[${index}]` : `.${key}`;
    note(parent, { ...one, path: path + one.path });
  }
}

/** Parses one document. Give it text with `write`, and take what it found so far with `take`. */
export class SitemapDocument {
  root: Root | undefined;
  private readonly sax = new SAXParser(true, {
    xmlns: true,
    strictEntities: true,
  });

  private found: Found[] = [];
  private readonly frames: Frame[] = [];
  /** How many elements are open inside one that isn't supported, itself included. */
  private skipped = 0;
  private entries = 0;
  private tagLine = 1;
  private entryLine = 1;
  private entryEnd = 0;

  constructor(
    private readonly roots: readonly Root[],
    private readonly maxEntries: number
  ) {
    const { sax } = this;
    // Without this, sax reads the rest of the text first, and throws then
    sax.onerror = ({ message }) => {
      const [reason] = message.split('\n');
      throw new TypeError(`Can't read the XML at line ${this.line}: ${reason}`);
    };

    sax.onopentagstart = () => {
      this.tagLine = this.line;
    };
    sax.onopentag = (tag) => this.openTag(tag);
    sax.ontext = sax.oncdata = (text) => this.addText(text);
    sax.onclosetag = () => this.closeTag();
  }

  write(text: string | Uint8Array): void {
    this.sax.write(text);
    // One entry can't be longer than a whole sitemap, and it is in memory until it ends
    if (this.sax.position - this.entryEnd > LIMITS.MAX_SITEMAP_BYTES) {
      throw new RangeError(
        `An entry after line ${this.entryLine} is longer than ${LIMITS.MAX_SITEMAP_BYTES} characters`
      );
    }
  }

  end(): void {
    this.sax.close();
    if (this.root === undefined) {
      throw new TypeError(
        'This is not a sitemap or an index. It has no element'
      );
    }
  }

  take(): Found[] {
    const { found } = this;
    this.found = [];
    return found;
  }

  /** From 1. A line break counts for the next line, but it can also end the name of a tag. */
  private get line(): number {
    return this.sax.line + (this.sax.column === 0 ? 0 : 1);
  }

  private openTag(tag: QualifiedTag): void {
    if (this.skipped > 0) {
      this.skipped++;
      return;
    }
    const name = knownName(tag);
    if (this.root === undefined) {
      this.root = this.checkRoot(tag, name);
      return;
    }
    const parent = this.frames.at(-1);
    if (!parent) {
      const { tag: entryTag, rule } = ENTRIES[this.root];
      if (name !== entryTag) {
        this.skipped = 1;
        this.found.push({
          line: this.tagLine,
          issues: [
            {
              effect: 'unsupported',
              path: name ?? tag.name,
              message: `is not a <${entryTag}>`,
              line: this.tagLine,
            },
          ],
        });
        return;
      }
      if (++this.entries > this.maxEntries) {
        throw new RangeError(
          `This <${this.root}> has more than ${this.maxEntries} entries. To read them, raise maxEntries`
        );
      }
      this.entryLine = this.tagLine;
      this.push(open(rule), tag);
      return;
    }

    const child =
      name === undefined ? undefined : parent.rule.children?.get(name);
    if (child) {
      this.push(open(child), tag);
      return;
    }
    this.skipped = 1;
    const { prefix } = parent.rule;
    note(parent, {
      effect: 'unsupported',
      path: `.${prefix && name?.startsWith(prefix) ? name.slice(prefix.length) : (name ?? tag.name)}`,
      message: 'is not supported',
    });
  }

  private push(frame: Frame, { attributes }: QualifiedTag): void {
    for (const name in attributes) {
      const { prefix, value } = attributes[name];
      if (prefix === 'xmlns') continue;
      if (frame.rule.attributes.includes(name)) {
        if (frame.attributes === NONE) frame.attributes = {};
        frame.attributes[name] = value;
      } else {
        note(frame, {
          effect: 'unsupported',
          path: `:${name}`,
          message: 'is not supported',
        });
      }
    }
    this.frames.push(frame);
  }

  private checkRoot({ name, local, uri }: QualifiedTag, known?: string): Root {
    if (isRoot(known)) {
      if (this.roots.includes(known)) return known;
      throw new TypeError(OTHER_READER[known]);
    }
    throw new TypeError(
      isRoot(local)
        ? `<${name}> has the namespace ${uri}. It must be ${SITEMAP_NAMESPACE_URI}`
        : `This is not a sitemap or an index. It starts with <${name}>`
    );
  }

  private addText(text: string): void {
    const frame = this.frames.at(-1);
    if (this.skipped > 0 || !frame?.rule.read) return;
    if (frame.isTooLong) return;
    if (frame.text.length + text.length > LIMITS.MAX_PARSER_CHAR_DATA_LENGTH) {
      frame.isTooLong = true;
      frame.text = '';
    } else {
      frame.text += text;
    }
  }

  private closeTag(): void {
    if (this.skipped > 0) {
      this.skipped--;
      return;
    }
    const frame = this.frames.pop();
    if (!frame) return;
    const parent = this.frames.at(-1);
    if (parent) settle(parent, frame);
    else this.endEntry(frame);
  }

  private endEntry({ values, lost, notes }: Frame): void {
    this.entryEnd = this.sax.position;
    const line = this.entryLine;
    if (!('url' in values)) {
      const message = lost?.get('url') ?? 'is missing';
      this.found.push({
        line,
        issues: [{ effect: 'entry-dropped', path: 'url', message, line }],
      });
      return;
    }
    const url = values.url as string;
    this.found.push({
      line,
      entry: values,
      issues:
        notes?.map(({ effect, path, message }) => ({
          effect,
          path: path.slice(1),
          message,
          url,
          line,
        })) ?? NO_ISSUES,
    });
  }
}
