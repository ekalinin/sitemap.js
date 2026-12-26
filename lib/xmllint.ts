import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { XMLLintUnavailable } from './errors.js';
import { findUp } from './utils.js';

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
 * Tell a schema that failed to load from XML that failed validation. xmllint's
 * exit code can't: a skipped import looks like invalid XML (3), and malformed
 * XML hides a schema that didn't compile (1 instead of 5).
 *
 * xmllint prints its messages about the schemas, then `control.xml validates`,
 * then its messages about the XML. Those quote the XML, so only the text before
 * the control file's result can be trusted.
 *
 * @returns what xmlLint rejects with: the messages about the XML are left out
 * if validation could not run
 */
function toRejection(error: Error, stderr: string): [Error, string?] {
  const control = /^.*control\.xml validates\r?\n/m.exec(stderr);
  const schemaMessages = control ? stderr.slice(0, control.index) : stderr;
  const address =
    /(?:Failed to locate a schema at location|Failed to parse the XML resource|The XML document) '([^']+)'/.exec(
      schemaMessages
    )?.[1];
  if (address) {
    const problem = /^https?:/.test(address)
      ? 'could not be downloaded. Validation needs network access.'
      : 'could not be loaded.';
    return [
      new Error(`Could not validate: the schema ${address} ${problem}`, {
        cause: error,
      }),
    ];
  }
  if (!control) {
    return [error];
  }
  // Node copies all of stderr into the message
  error.message = error.message.replace(control[0], '');
  return [error, stderr.slice(control.index + control[0].length)];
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
 * (xmllint missing or not executable, a schema not found or not loaded, or
 * the stream failed).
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
    const args = [
      '--schema',
      pathToFileURL(schema).href, // A path with #, ? or % breaks its imports
      '--noout',
      join(dirname(schema), 'control.xml'), // See toRejection
      '-', // Always read from stdin for security
    ];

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
          reject(toRejection(error, stderr));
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
