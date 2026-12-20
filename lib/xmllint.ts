import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { XMLLintUnavailable } from './errors.js';
import { findUp } from './utils.js';

/**
 * Finds `schema/all.xsd`, which ships with this package.
 *
 * Walks up from this module's own directory rather than `process.cwd()`, so
 * the lookup works however the code is run: from source (`lib/xmllint.ts`),
 * from the build (`dist/lib/xmllint.js`), or installed as a dependency
 * (`node_modules/sitemap/dist/lib/xmllint.js`), whatever the caller's working
 * directory is. `cli.ts` finds `package.json` the same way.
 *
 * @throws {Error} if the schema is not found
 * @returns {string} the path to `all.xsd`
 */
function findSchema(): string {
  const schema = findUp('schema/all.xsd', import.meta.dirname);
  if (!schema) {
    throw new Error(
      `Schema not found: no schema/all.xsd in ${import.meta.dirname} or any parent directory`
    );
  }
  return schema;
}

/**
 * Verify the passed in xml is valid. Requires xmllib be installed
 *
 * Security: This function always pipes XML content via stdin to prevent
 * command injection vulnerabilities. Never pass user-controlled strings
 * as file path arguments to xmllint.
 *
 * @return {Promise<void>} resolves on valid. Rejects with [error, stderr] when
 * the xml is invalid, or with [error] alone when validation could not run
 * (xmllint missing or not executable, the schema not found, or the stream
 * failed).
 */
export function xmlLint(xml: string | Readable): Promise<void> {
  return new Promise((resolve, reject): void => {
    let schema: string;
    try {
      schema = findSchema();
    } catch (err) {
      reject([err]);
      return;
    }
    const args = ['--schema', schema, '--noout', '-'];

    const xmllint = execFile('xmllint', args, (error, stdout, stderr): void => {
      if (typeof xml !== 'string' && xml && !xml.readableEnded) {
        if (xmllint.stdin) {
          xml.unpipe(xmllint.stdin);
        }
        xml.destroy();
      }
      if (error) {
        const { code, syscall } = error as NodeJS.ErrnoException;
        if (code === 'ENOENT') {
          reject([new XMLLintUnavailable()]);
        } else if (syscall?.startsWith('spawn')) {
          reject([error]);
        } else {
          reject([error, stderr]);
        }
        return;
      }
      resolve();
    });

    if (xmllint.stdin) {
      xmllint.stdin.on('error', (): void => undefined);

      if (typeof xml === 'string') {
        xmllint.stdin.write(xml);
        xmllint.stdin.end();
      } else if (xml) {
        finished(xml, { writable: false }).catch((err: Error) => {
          reject([err]);
          xmllint.kill();
        });
        // eslint-disable-next-line no-restricted-syntax -- finished() above handles the error, and pipeline() would report an early exit of xmllint as EPIPE
        xml.pipe(xmllint.stdin);
      }
    }

    if (xmllint.stdout) {
      xmllint.stdout.unpipe();
    }
  });
}
