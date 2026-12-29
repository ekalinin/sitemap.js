#!/usr/bin/env node
import { createReadStream, readFileSync } from 'node:fs';
import {
  Readable,
  Transform,
  pipeline,
  type TransformCallback,
  type Writable,
} from 'node:stream';
import { URL } from 'node:url';
import { parseArgs } from 'node:util';

import { xmlLint } from './lib/xmllint.js';
import { LIMITS, SITEMAP_NAMESPACE_URI } from './lib/constants.js';
import { InvalidLimitError, XMLLintUnavailable } from './lib/errors.js';
import {
  ObjectStreamToJSON,
  XMLToSitemapItemStream,
} from './lib/sitemap-parser.js';
import {
  createGzipStreams,
  findUp,
  lineSeparatedURLsToSitemapOptions,
  openSitemapFile,
  pipeInto,
} from './lib/utils.js';
import { SitemapStream } from './lib/sitemap-stream.js';
import { SitemapAndIndexStream } from './lib/sitemap-index-stream.js';
import { ErrorLevel } from './lib/types.js';
import { validateLimit } from './lib/validation.js';

/**
 * Locate the package manifest by walking up from this module's directory.
 *
 * Resolving it at a hardcoded relative depth has broken twice already, because
 * the correct depth depends on the build's output layout (`dist/esm/cli.js`
 * needed `../../`, `dist/cli.js` needs `../`). Walking up finds it whichever
 * layout this file is running from, source or built.
 */
const findPackageJson = (): string => {
  const packageJson = findUp('package.json', import.meta.dirname);
  if (!packageJson) {
    throw new Error('Could not locate package.json');
  }
  return packageJson;
};

const packageJson = JSON.parse(readFileSync(findPackageJson(), 'utf8'));

const parseCliArgs = () => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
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
      },
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    console.error('Run `sitemap --help` for a list of options.');
    process.exit(2);
  }
};
const { values: argv, positionals } = parseCliArgs();

const pickStreamOrArg = (): Readable => {
  if (!positionals.length) {
    return process.stdin;
  } else {
    return createReadStream(positionals[0], { encoding: 'utf8' });
  }
};

/**
 * Pipe `streams` together and write the result to stdout. On failure, print
 * the error message (not an unhandled-error stack trace) and exit with 1.
 *
 * With `quietEPIPE`, a reader that closes stdout early (such as `| head`) is
 * not a failure. Leave it off when the pipeline writes files as it goes, since
 * stopping early leaves them incomplete.
 */
function pipeToStdout(
  streams: [Readable, ...Writable[]],
  { quietEPIPE }: { quietEPIPE: boolean }
): void {
  pipeline([...streams, process.stdout], (err) => {
    if (
      !err ||
      (quietEPIPE && (err as NodeJS.ErrnoException).code === 'EPIPE')
    ) {
      return;
    }
    console.error(err.message);
    process.exitCode = 1;
  });
}

/**
 * Yield every item of each source in turn, so later sources start only after
 * earlier ones have ended
 */
async function* concatSources(
  ...sources: (() => AsyncIterable<unknown>)[]
): AsyncGenerator<unknown> {
  for (const source of sources) {
    yield* source();
  }
}

/**
 * Ends the last line too, so that `wc -l` and `while read` count every entry.
 * `ObjectStreamToJSON` doesn't, and library users may split its output on `\n`.
 */
class LineTerminatedJSON extends ObjectStreamToJSON {
  _flush(cb: TransformCallback): void {
    if (this.lineSeparated && this.firstWritten) {
      this.push('\n');
    }
    super._flush(cb);
  }
}

function getStream(): Readable {
  if (positionals.length) {
    return createReadStream(positionals[0]);
  } else {
    console.warn(
      'Reading from stdin. If you are not piping anything in, this command is not doing anything'
    );
    return process.stdin;
  }
}
if (argv.version) {
  console.log(packageJson.version);
} else if (argv.help) {
  console.log(`
Turn a list of urls into a sitemap xml.
Options:
  --help                 Print this text
  --version              Print the version
  --validate             Check a sitemap or a sitemap index against the schemas
  --index                Create an index and stream that out. Writes out sitemaps along the way.
  --index-base-url       Base url the sitemaps will be hosted eg. https://example.com/sitemaps/
  --limit=45000          Set a custom limit to the items per sitemap
  --parse                Read sitemap XML and print one JSON object per line
  --prepend=sitemap.xml  Prepend the streamed in sitemap configs to sitemap.xml
  --gzip                 Compress output. With --index, also gzips each sitemap
                         and names it sitemap-N.xml.gz
  --single-line-json     With --parse, print one JSON array instead of one object per line

# examples

Generate a sitemap index file as well as sitemaps
  npx sitemap --gzip --index --index-base-url https://example.com/path/to/sitemaps/ < listofurls.txt > sitemap-index.xml.gz

Add to a sitemap
  npx sitemap --prepend sitemap.xml < listofurls.json

Turn an existing sitemap into configuration understood by the sitemap library
  npx sitemap --parse sitemap.xml

Use XMLLib to validate your sitemap (requires xmllib)
  npx sitemap --validate sitemap.xml
`);
} else if (positionals.length > 1) {
  console.error(
    `Expected at most one input file, but got ${positionals.length}: ${positionals.join(', ')}`
  );
  console.error('Run `sitemap --help` for a list of options.');
  process.exitCode = 2;
} else if (argv.parse) {
  const toJSON = new LineTerminatedJSON({
    lineSeparated: !argv['single-line-json'],
  });
  const streams: [Readable, ...Writable[]] = [
    getStream(),
    new XMLToSitemapItemStream({ level: ErrorLevel.THROW }),
    toJSON,
  ];
  if (argv.gzip) {
    toJSON.setEncoding('utf8');
    streams.push(...createGzipStreams());
  }
  pipeToStdout(streams, { quietEPIPE: true });
} else if (argv.validate) {
  xmlLint(getStream())
    .then((): void => console.log('valid'))
    .catch(([error, stderr]: [Error | null, Buffer?]): void => {
      if (error instanceof XMLLintUnavailable || stderr === undefined) {
        console.error(error?.message);
        process.exitCode = 2;
        return;
      } else {
        console.log(stderr);
        process.exitCode = 1;
      }
    });
} else if (argv.index) {
  const limit =
    argv.limit === undefined
      ? undefined
      : /^\d+$/.test(argv.limit)
        ? Number(argv.limit)
        : NaN;
  try {
    if (limit !== undefined) {
      validateLimit(limit);
    }
  } catch {
    console.error(`--limit: ${new InvalidLimitError(argv.limit).message}`);
    process.exit(2);
  }
  const baseURL = argv['index-base-url'];
  if (!baseURL) {
    throw new Error(
      "You must specify where the sitemaps will be hosted. use --index-base-url 'https://example.com/path'"
    );
  }
  const sms = new SitemapAndIndexStream({
    limit,
    getSitemapStream: (i) =>
      openSitemapFile(i, new SitemapStream(), {
        destinationDir: '.',
        gzip: Boolean(argv.gzip),
        toURL: (fileName) => new URL(fileName, baseURL).toString(),
        urlParamName: '--index-base-url',
        onError: (err) => sms.destroy(err),
      }),
  });
  const streams: [Readable, ...Writable[]] = [
    lineSeparatedURLsToSitemapOptions(pickStreamOrArg()),
    sms,
  ];
  if (argv.gzip) {
    streams.push(...createGzipStreams());
  }
  pipeToStdout(streams, { quietEPIPE: false });
} else {
  const prepend = argv.prepend;
  const SPLIT_ADVICE = prepend
    ? 'To split them across sitemaps, pass both the existing and the new URLs to --index, which ignores --prepend'
    : 'To split them across sitemaps, use --index';
  const sources: (() => AsyncIterable<unknown>)[] = [];
  if (prepend) {
    sources.push(async function* () {
      const parser = new XMLToSitemapItemStream();
      parser.once('maxEntriesExceeded', (max: number) => {
        parser.destroy(
          new Error(
            `--prepend file ${prepend} has more than ${max} URLs, the most a sitemap may hold. ${SPLIT_ADVICE}`
          )
        );
      });
      yield* pipeInto(parser, createReadStream(prepend));
      if (parser.entryCount === 0 && parser.errorCount > 0) {
        throw new Error(
          `No URLs could be read from --prepend file ${prepend}. Check that it is a sitemap with the namespace ${SITEMAP_NAMESPACE_URI}`
        );
      }
    });
  }
  sources.push(() => lineSeparatedURLsToSitemapOptions(pickStreamOrArg()));

  const tooMany = prepend
    ? `--prepend file ${prepend} and the new URLs together have`
    : 'The input has';
  let total = 0;
  const streams: [Readable, ...Writable[]] = [
    Readable.from(concatSources(...sources)),
    new Transform({
      objectMode: true,
      transform(
        item: unknown,
        _encoding: string,
        callback: (error?: Error | null, data?: unknown) => void
      ): void {
        total++;
        if (total > LIMITS.MAX_SITEMAP_ITEM_LIMIT) {
          callback(
            new Error(
              `${tooMany} more than ${LIMITS.MAX_SITEMAP_ITEM_LIMIT} URLs, the most a sitemap may hold. ${SPLIT_ADVICE}`
            )
          );
          return;
        }
        callback(null, item);
      },
    }),
    new SitemapStream(),
  ];
  if (argv.gzip) {
    streams.push(...createGzipStreams());
  }
  pipeToStdout(streams, { quietEPIPE: true });
}
