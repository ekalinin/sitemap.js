/** What replaces each v10 flag. The first match counts, as `--index` ignores `--prepend`. */
const REPLACEMENTS: readonly [flag: string, command: string][] = [
  ['--single-line-json', 'sitemap read FILE | jq -sc .'],
  ['--parse', 'sitemap read FILE'],
  ['--validate', 'sitemap check FILE'],
  ['--index', 'sitemap split FILE -H SITE --base URL -o FOLDER'],
  ['--prepend', 'sitemap write OLD NEW'],
  ['--gzip', 'sitemap write FILE --gzip'],
];

/** The note for a v10 command line, if it has a flag that v12 removes. */
export function noteFor(flags: ReadonlySet<string>): string | undefined {
  const found = REPLACEMENTS.find(([flag]) => flags.has(flag));
  return found && `note: ${found[0]} is deprecated. Use: ${found[1]}`;
}
