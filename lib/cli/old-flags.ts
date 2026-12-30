import { parseArgs } from 'node:util';

/** The options of v10, which `lib/cli-v10.ts` reads again. */
const OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
  validate: { type: 'boolean' },
  index: { type: 'boolean' },
  'index-base-url': { type: 'string' },
  limit: { type: 'string' },
  parse: { type: 'boolean' },
  'single-line-json': { type: 'boolean' },
  prepend: { type: 'string' },
  gzip: { type: 'boolean' },
} as const;

type Flags = Partial<Record<keyof typeof OPTIONS, string | boolean>>;

/** What does the same as these flags. In the order of v10, where `--parse` wins over the flags after it. */
function replacementFor(flags: Flags): [flag: string, command: string] | [] {
  const gzip = flags.gzip ? ' --gzip' : '';
  if (flags.parse) {
    const array = flags['single-line-json'] ? ' | jq -sc .' : '';
    return ['parse', `read FILE${array}${flags.gzip ? ' | gzip' : ''}`];
  }
  if (flags.validate) return ['validate', 'check FILE'];
  if (flags.index) {
    const limit = flags.limit === undefined ? '' : ' --limit N';
    return ['index', `split FILE -H SITE --base URL -o FOLDER${limit}${gzip}`];
  }
  if (flags.prepend) return ['prepend', `write OLD NEW${gzip}`];
  const [first] = Object.keys(flags);
  return first === undefined ? [] : [first, `write FILE${gzip}`];
}

/** What to do before v10 runs: print the new help in its place, or a note if v12 removes a flag. */
export function readOldFlags(args: string[]): {
  isHelp?: boolean;
  note?: string;
} {
  let flags: Flags;
  try {
    ({ values: flags } = parseArgs({
      args,
      allowPositionals: true,
      options: OPTIONS,
    }));
  } catch {
    // v10 says what is wrong
    return {};
  }
  if (flags.version) return {};
  if (flags.help) return { isHelp: true };
  const [flag, command] = replacementFor(flags);
  return flag === undefined
    ? {}
    : { note: `note: --${flag} is deprecated. Use: sitemap ${command}` };
}
