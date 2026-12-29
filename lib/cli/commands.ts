import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { LIMITS } from '../constants.js';

/** What a command line asks for. `-` is standard input, and there is always a file. */
export type Command =
  | { run: 'help'; text: string }
  | {
      run: 'write';
      files: string[];
      hostname: string | undefined;
      out: string | undefined;
      skipInvalid: boolean;
      gzip: boolean;
    }
  | { run: 'read'; files: string[]; fields: string[] | undefined }
  | {
      run: 'check';
      files: string[];
      hostname: string | undefined;
      format: 'text' | 'github';
    }
  | { run: 'diff'; from: string; to: string }
  | {
      run: 'split';
      files: string[];
      hostname: string;
      out: string;
      base: string | undefined;
      limit: number | undefined;
      gzip: boolean;
    };

const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;
const hostname = { ...text, short: 'H' } as const;
const out = { ...text, short: 'o' } as const;

/** The parser and the help both come from this table. */
const COMMANDS = {
  write: {
    does: 'Turn a list of URLs into a sitemap, or join several',
    use: '[file...]',
    options: { hostname, out, 'skip-invalid': flag, gzip: flag },
    example:
      'echo https://example.com/new | sitemap write sitemap.xml - -o sitemap.xml',
  },
  read: {
    does: 'Print each page as one line of JSON',
    use: '[file or URL...]',
    options: { fields: { ...text, short: 'f' } },
    example: 'sitemap read -f url,lastmod sitemap.xml | sort',
  },
  check: {
    does: 'List the problems',
    use: '[file...]',
    options: { hostname, format: text },
    example: 'sitemap check -H https://example.com sitemap.xml',
  },
  diff: {
    does: 'Compare the pages of two sitemaps or lists',
    use: 'OLD NEW',
    options: {},
    example: 'sitemap diff old.xml new.xml',
  },
  split: {
    does: 'Turn a long list into sitemaps and an index',
    use: '[file...]',
    options: { hostname, out, base: text, limit: text, gzip: flag },
    example: 'sitemap split books.txt -H https://example.com -o public',
  },
} as const satisfies Record<
  string,
  {
    does: string;
    use: string;
    options: ParseArgsOptionsConfig;
    example: string;
  }
>;
export type Name = keyof typeof COMMANDS;

/** The value that each option takes, and what it does. */
const OPTIONS: Record<string, readonly [value: string, does: string]> = {
  hostname: [
    'URL',
    'The site, such as https://example.com. Entries can then be paths that start with /',
  ],
  out: [
    'PATH',
    'Write here, and only on success. A file for write, and a folder for the others',
  ],
  'skip-invalid': [
    '',
    'Leave out bad lines and write the rest. Exits with 1 if there were any',
  ],
  gzip: ['', 'Compress the result'],
  fields: [
    'LIST',
    'Print these fields with tabs between them, such as url,lastmod',
  ],
  format: ['NAME', 'text, or github to mark lines in a pull request'],
  base: [
    'URL',
    'Where the files will be served, if not at the root of the site',
  ],
  limit: ['N', 'URLs per sitemap. The default is 45,000'],
};

const FIELDS: readonly string[] = [
  'url',
  'sitemap',
  'lastmod',
  'changefreq',
  'priority',
  'img',
  'video',
  'news',
  'links',
];

/** The command line makes no sense, so the command can't run. */
export class UsageError extends Error {
  constructor(name: Name, message: string) {
    super(`${message}\nTry 'sitemap ${name} --help'`);
  }
}

export const isCommand = (name: string | undefined): name is Name =>
  name !== undefined && Object.hasOwn(COMMANDS, name);

export function helpFor(name: Name): string {
  const { does, use, options, example } = COMMANDS[name];
  const rows = Object.entries<ParseArgsOptionsConfig[string]>(options).map(
    ([option, { short }]) => {
      const [value, about] = OPTIONS[option];
      return `  ${short ? `-${short},` : '   '} --${option.padEnd(13)}${value.padEnd(8)}${about}\n`;
    }
  );
  const list = rows.length > 0 ? `${rows.join('')}\n` : '';
  return `Usage: sitemap ${name}${list && ' [options]'} ${use}\n\n${does}.\n\n${list}  ${example}\n`;
}

export function parseCommand(name: Name, args: readonly string[]): Command {
  const fail = (message: string): never => {
    throw new UsageError(name, message);
  };
  const { values, positionals } = (() => {
    const options: ParseArgsOptionsConfig = {
      ...COMMANDS[name].options,
      help: { ...flag, short: 'h' },
    };
    try {
      return parseArgs({ args: [...args], allowPositionals: true, options });
    } catch (error) {
      const [reason] = (error as Error).message.split('. To specify');
      return fail(`${name}: ${reason}`);
    }
  })();
  if (values.help) return { run: 'help', text: helpFor(name) };

  const get = (option: string): string | undefined => {
    const value = values[option] as string | undefined;
    return value === '' ? fail(`--${option} is empty`) : value;
  };
  const need = (option: string): string =>
    get(option) ?? fail(`${name} needs --${option}`);
  if (positionals.filter((file) => file === '-').length > 1) {
    fail('Standard input can be read only once');
  }
  const files = positionals.length > 0 ? positionals : ['-'];
  const gzip = values.gzip === true;

  switch (name) {
    case 'write':
      return {
        run: name,
        files,
        hostname: get('hostname'),
        out: get('out'),
        skipInvalid: values['skip-invalid'] === true,
        gzip,
      };
    case 'read': {
      const fields = get('fields')?.split(',');
      const unknown = fields?.find((field) => !FIELDS.includes(field));
      if (unknown !== undefined) {
        fail(`"${unknown}" is not a field. The fields are ${FIELDS.join(',')}`);
      }
      return { run: name, files, fields };
    }
    case 'check': {
      const format = get('format') ?? 'text';
      return format === 'text' || format === 'github'
        ? { run: name, files, hostname: get('hostname'), format }
        : fail('--format must be text or github');
    }
    case 'diff': {
      const [from, to] = positionals;
      return positionals.length === 2
        ? { run: name, from, to }
        : fail(`diff takes two files, and got ${positionals.length}`);
    }
    case 'split': {
      const limit = get('limit');
      const max = LIMITS.MAX_SITEMAP_ITEM_LIMIT;
      const isWhole = limit === undefined || /^\d+$/.test(limit);
      if (!isWhole || Number(limit) < 1 || Number(limit) > max) {
        fail(`--limit must be a whole number from 1 to ${max}`);
      }
      return {
        run: name,
        files,
        hostname: need('hostname'),
        out: need('out'),
        base: get('base'),
        limit: limit === undefined ? undefined : Number(limit),
        gzip,
      };
    }
  }
}
