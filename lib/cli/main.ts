import { join, basename } from 'node:path';
import { inspect, styleText } from 'node:util';
import { gzipSync } from 'node:zlib';
import { LIMITS } from '../constants.js';
import { writeSitemap } from '../files/write-sitemap.js';
import { parseAddress } from '../xml/address.js';
import { entryWriter, format, INDEX, SITEMAP } from '../xml/format.js';
import { locate } from '../xml/location.js';
import type { Issue, SitemapEntry } from '../xml/types.js';
import {
  parseCommand,
  UsageError,
  type Command,
  type Name,
} from './commands.js';
import { rowsOf, type Row } from './input.js';
import {
  at,
  leave,
  print,
  save,
  say,
  sayNextStep,
  Stop,
  systemError,
  type Place,
} from './output.js';
import { describe, noteDropped, noteOnce } from './problems.js';

type Asked<Run extends Command['run']> = Extract<Command, { run: Run }>;
type Status = 0 | 1;

const CHUNK_LENGTH = 65_536;
/** Its path can't be replaced, and it may be a file that has other content already. */
const STDOUT = /^(?:-|\/dev\/(?:stdout|fd\/1)|\/proc\/self\/fd\/1)$/;
/** Room for the line breaks that `write` adds. */
const MAX_BYTES = LIMITS.MAX_SITEMAP_BYTES - LIMITS.MAX_SITEMAP_ITEM_LIMIT - 3;

const urlOf = (entry: Row['entry']): unknown =>
  typeof entry === 'string' ? entry : entry?.url;
const plural = (count: number, word: string): string =>
  `${count.toLocaleString('en')} ${word}${count === 1 ? '' : 's'}`;

/** Checks the options that say where a site is. */
function locationOf(
  hostname: string,
  base?: string
): ReturnType<typeof locate> {
  try {
    return locate({
      hostname,
      ...(base !== undefined && { sitemapBase: base }),
    });
  } catch (error) {
    const { message } = error as Error;
    throw new Stop(
      message
        .replace(/^sitemapBase/, '--base')
        .replace(/^hostname/, '--hostname'),
      2
    );
  }
}

/** Finds pages that were there before. */
function duplicates(
  hostname: string | undefined
): (row: Row) => string | undefined {
  const seen = new Map<string, Place>();
  return ({ kind, entry, place }) => {
    const address = parseAddress(urlOf(entry), hostname);
    if (typeof address !== 'string') return undefined;
    const key = kind === 'page' ? address : `${kind} ${address}`;
    const first = seen.get(key);
    if (first) return `${address} is already at ${at(first)}`;
    seen.set(key, place);
    return undefined;
  };
}

/** The pages for a sitemap. It reports every bad line, and then fails if there was one, before anything is written. */
class Pages {
  problems = 0;
  private place: Place = { file: '-' };
  private readonly note = noteOnce();

  constructor(
    private readonly options: {
      files: string[];
      hostname: string | undefined;
      skipInvalid?: boolean;
    }
  ) {}

  /** For the writer, which reports one entry before it asks for the next. */
  readonly onIssue = (issue: Issue): void => this.tell(this.place, issue);

  async *entries(): AsyncGenerator<SitemapEntry> {
    const { files, hostname, skipInvalid } = this.options;
    const duplicateOf = duplicates(hostname);
    let count = 0;
    for (const file of files) {
      for await (const row of rowsOf(file, (place, issue) =>
        this.tell(place, issue)
      )) {
        if (row.kind === 'sitemap') {
          throw new Stop(
            'This is an index, and it lists sitemaps, not pages. To get the pages, read it from its web address',
            1,
            row.place
          );
        }
        const problem = duplicateOf(row);
        if (problem !== undefined) {
          say(`note: ${at(row.place)}: ${problem}, so this one is left out`);
          continue;
        }
        count++;
        this.place = row.place;
        yield row.entry;
      }
    }
    if (this.problems > 0 && !skipInvalid) {
      throw new Stop(
        `Nothing was written, because of ${plural(this.problems, 'problem')}${skipInvalid === undefined ? '' : '. To leave those lines out, use --skip-invalid'}`,
        1
      );
    }
    // A command that failed in a pipe leaves an empty list behind
    if (count === 0)
      throw new Stop('There are no pages, so nothing was written', 1);
  }

  private tell(place: Place, issue: Issue): void {
    if (issue.effect === 'unsupported') this.note(place, issue);
    else if (issue.effect === 'warning')
      say(`note: ${at(place)}: ${describe(issue)}`);
    else if (issue.effect === 'value-dropped') noteDropped(place, issue);
    else {
      this.problems++;
      say(
        `${at(place)}: ${describe(issue, this.options.hostname === undefined)}`
      );
    }
  }
}

async function write({
  files,
  hostname,
  out,
  skipInvalid,
  gzip,
}: Asked<'write'>): Promise<Status> {
  if (hostname !== undefined) locationOf(hostname);
  const pages = new Pages({ files, hostname, skipInvalid });
  const chunks: string[] = [];
  try {
    const xml = format(
      SITEMAP,
      pages.entries(),
      {
        ...(hostname !== undefined && { hostname }),
        onIssue: pages.onIssue,
        skipInvalid: true,
      },
      {
        name: 'One sitemap',
        maxBytes: MAX_BYTES,
        nothingIf: { unusable: true },
      }
    );
    // One page on each line, for grep, git and the lines that `check` names
    for await (const chunk of xml) {
      chunks.push(chunk.replaceAll('</url>', '</url>\n'));
    }
  } catch (error) {
    if (error instanceof RangeError) {
      throw new Stop(`${error.message}. For more, use sitemap split`, 1);
    }
    throw error;
  }
  if (chunks.length === 0)
    throw new Stop('There are no pages, so nothing was written', 1);
  const text = chunks
    .join('')
    .replace(/^(<\?xml.*?\?>)(<urlset.*?>)/, '$1\n$2\n');
  const xml = Buffer.from(`${text}\n`);
  const isFile = out !== undefined && !STDOUT.test(out);
  const content = gzip || (isFile && out.endsWith('.gz')) ? gzipSync(xml) : xml;
  if (isFile) await save(out, content);
  else await print(content);
  return pages.problems > 0 ? 1 : 0;
}

async function split({
  files,
  hostname,
  out,
  base,
  limit,
  gzip,
}: Asked<'split'>): Promise<Status> {
  const { base: address, submissionOf } = locationOf(hostname, base);
  const pages = new Pages({ files, hostname });
  const { files: written, url } = await writeSitemap({
    hostname,
    sitemapBase: address,
    entries: pages.entries(),
    dir: out,
    gzip,
    skipInvalid: true,
    onIssue: pages.onIssue,
    ...(limit !== undefined && { limit }),
  });
  await print(written.map((file) => `${join(out, basename(file))}\n`).join(''));
  sayNextStep(
    submissionOf(basename(new URL(url).pathname)),
    new URL('/robots.txt', hostname).href
  );
  return 0;
}

/** Leaves out the empty lists that the reader gives. */
const jsonOf = ({ kind, entry }: Row): Record<string, unknown> => {
  const { url, ...others } =
    typeof entry === 'string' ? { url: entry } : { ...entry };
  const rest = Object.entries(others).filter(
    ([, value]) => !(Array.isArray(value) && value.length === 0)
  );
  return {
    [kind === 'page' ? 'url' : 'sitemap']: url,
    ...Object.fromEntries(rest),
  };
};
const cellOf = (value: unknown): string =>
  (typeof value === 'object' && value !== null
    ? JSON.stringify(value)
    : String(value ?? '')
  ).replace(/[\t\r\n]+/g, ' ');

/** Prints nothing if it fails, so that `read | write` can't replace a sitemap with half of it. */
async function read({ files, fields }: Asked<'read'>): Promise<Status> {
  const note = noteOnce();
  let problems = 0;
  let badLines = 0;
  const chunks: string[] = [];
  let text = '';
  for (const file of files) {
    const rows = rowsOf(file, (place, issue, isList) => {
      if (issue.effect === 'unsupported') note(place, issue);
      else if (issue.effect !== 'warning') {
        problems++;
        if (isList) badLines++;
        say(`${at(place)}: ${describe(issue)}`);
      }
    });
    for await (const row of rows) {
      const json = jsonOf(row);
      text += `${fields ? fields.map((field) => cellOf(json[field])).join('\t') : JSON.stringify(json)}\n`;
      if (text.length < CHUNK_LENGTH) continue;
      chunks.push(text);
      text = '';
    }
  }
  if (badLines > 0)
    throw new Stop(
      `Nothing was printed, because of ${plural(badLines, 'bad line')}`,
      1
    );
  for (const chunk of [...chunks, text]) await print(chunk);
  return problems > 0 ? 1 : 0;
}

/** https://docs.github.com/actions/reference/workflow-commands-for-github-actions */
const escaped = (text: string, isProperty = false): string => {
  const data = text
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
  return isProperty ? data.replaceAll(':', '%3A').replaceAll(',', '%2C') : data;
};

async function check({
  files,
  hostname,
  format: style,
}: Asked<'check'>): Promise<Status> {
  if (hostname !== undefined) locationOf(hostname);
  const note = noteOnce();
  const duplicateOf = duplicates(hostname);
  const counts = { page: 0, sitemap: 0 };
  let problems = 0;
  let lines = '';
  const add = (place: Place, problem: string): void => {
    problems++;
    process.exitCode = 1; // Also if `| head` ends the command
    const { file, line } = place;
    lines +=
      style === 'github'
        ? `::error file=${escaped(file, true)}${line === undefined ? '' : `,line=${line}`}::${escaped(problem)}\n`
        : `${at(place)}: ${problem}\n`;
  };
  const tell = (place: Place, issue: Issue, isList: boolean): void => {
    if (issue.effect === 'unsupported') note(place, issue);
    else add(place, describe(issue, isList && hostname === undefined));
  };
  let place: Place = { file: '-' };
  let isList = false;
  const report = (issue: Issue): void => tell(place, issue, isList);
  const writers = {
    page: entryWriter(SITEMAP, hostname, report),
    sitemap: entryWriter(INDEX, hostname, report),
  };
  for (const file of files) {
    try {
      for await (const row of rowsOf(file, tell)) {
        ({ place, isList } = row);
        counts[row.kind]++;
        // `write` completes a path in a sitemap, but crawlers need a full URL there
        const isUsable = writers[row.kind](row.entry, isList) !== undefined;
        const problem = isUsable ? duplicateOf(row) : undefined;
        if (problem !== undefined) add(place, problem);
        if (lines.length < CHUNK_LENGTH) continue;
        await print(lines);
        lines = '';
      }
    } catch (error) {
      // The other files may have problems too
      if (!(error instanceof Stop) || error.status === 2) throw error;
      add(error.place ?? { file }, error.reason);
    }
  }
  await print(lines);
  const found = [
    ...(counts.sitemap > 0
      ? [`${plural(counts.sitemap, 'sitemap')} in an index`]
      : []),
    ...(counts.page > 0 || counts.sitemap === 0
      ? [plural(counts.page, 'page')]
      : []),
  ];
  say(`${found.join(' and ')}, ${plural(problems, 'problem')}`);
  if (problems === 0 && counts.page + counts.sitemap === 0) {
    throw new Stop('There is nothing to check', 1);
  }
  return problems > 0 ? 1 : 0;
}

/** Each page as the XML that it makes, so that a sitemap and a list can be the same. */
async function contentOf(file: string): Promise<Map<string, string>> {
  const pages = new Map<string, string>();
  const note = noteOnce();
  // What both files lack can't be a difference, so say it
  const tell = (place: Place, issue: Issue): void => {
    if (issue.effect === 'value-dropped') noteDropped(place, issue);
    else if (issue.effect === 'unsupported') note(place, issue);
  };
  let place: Place = { file };
  const render = entryWriter(SITEMAP, undefined, (issue) => tell(place, issue));
  const rows = rowsOf(file, (where, issue) => {
    if (issue.effect === 'entry-dropped')
      throw new Stop(describe(issue), 2, where);
    tell(where, issue);
  });
  for await (const row of rows) {
    ({ place } = row);
    if (row.kind === 'sitemap') {
      throw new Stop(
        'This is an index, and it lists sitemaps, not pages',
        2,
        row.place
      );
    }
    const url = urlOf(row.entry);
    const address = parseAddress(url);
    const xml = render(row.entry)?.content;
    if (typeof address === 'string' && xml !== undefined)
      pages.set(address, xml);
    else pages.set(String(url), JSON.stringify(row.entry));
  }
  return pages;
}

async function diff({ from, to }: Asked<'diff'>): Promise<Status> {
  const paint = (color: 'red' | 'green' | 'yellow', line: string): string =>
    `${styleText(color, line, { stream: process.stdout })}\n`;
  const [old, now] = [await contentOf(from), await contentOf(to)];
  const lines: string[] = [];
  for (const url of old.keys()) {
    if (!now.has(url)) lines.push(paint('red', `- ${url}`));
  }
  for (const [url, xml] of now) {
    const before = old.get(url);
    if (before === undefined) lines.push(paint('green', `+ ${url}`));
    else if (before !== xml) lines.push(paint('yellow', `~ ${url}`));
  }
  const status = lines.length > 0 ? 1 : 0;
  process.exitCode = status; // Also if `| head` ends the command
  await print(lines.join(''));
  return status;
}

async function run(command: Command): Promise<Status> {
  switch (command.run) {
    case 'help':
      await print(command.text);
      return 0;
    case 'write':
      return write(command);
    case 'read':
      return read(command);
    case 'check':
      return check(command);
    case 'diff':
      return diff(command);
    case 'split':
      return split(command);
    case 'build':
      return (await import('./site.js')).build(command);
    case 'finish':
      return (await import('./site.js')).finish(command);
    case 'serve':
      return (await import('./site.js')).serve(command);
  }
}

/** Runs one command, and sets the exit status. */
export async function main(name: Name, args: readonly string[]): Promise<void> {
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    // Such as `| head`, which has what it needs
    if (error.code === 'EPIPE') process.exit();
    say(`sitemap: ${error.message}`);
    process.exit(2);
  });
  try {
    process.exitCode = await run(parseCommand(name, args));
  } catch (error) {
    const known = systemError(error);
    const isExpected = known instanceof Stop || known instanceof UsageError;
    say(`sitemap: ${isExpected ? known.message : inspect(known)}`);

    // For diff, 1 means a difference
    process.exitCode =
      known instanceof Stop && name !== 'diff' ? known.status : 2;
  }
  // A command that failed may leave a pipe open
  if (!process.stdin.destroyed) process.stdin.destroy();
  // A config may leave a database connection open
  if (name === 'build' || (name === 'serve' && process.exitCode !== 0)) {
    await leave();
  }
}
