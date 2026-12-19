import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const CACHE_FILE = path.join(import.meta.dirname, `~tempFile.tmp`);

/**
 * Whether the `xmllint` binary is available here. Tests that shell out to it
 * skip when it is missing.
 *
 * Probes by running the binary rather than via `which`, which is not a command
 * on Windows and so reported xmllint as missing on every Windows run.
 */
export const hasXMLLint = ((): boolean => {
  try {
    execFileSync('xmllint', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

export const VIDEO_SCHEMA =
  'http://www.google.com/schemas/sitemap-video/1.1/sitemap-video.xsd';
export const XML_SCHEMA = 'http://www.w3.org/2001/xml.xsd';

const stubSchema = (namespace: string, body = ''): string =>
  `<schema xmlns="http://www.w3.org/2001/XMLSchema" targetNamespace="${namespace}" elementFormDefault="qualified">${body}</schema>`;

const STUB_SCHEMAS: Record<string, string> = {
  [VIDEO_SCHEMA]: stubSchema(
    'http://www.google.com/schemas/sitemap-video/1.1',
    '<element name="video"><complexType><sequence><element name="title"/></sequence></complexType></element>'
  ),
  'http://www.google.com/schemas/sitemap-image/1.1/sitemap-image.xsd':
    stubSchema('http://www.google.com/schemas/sitemap-image/1.1'),
  'http://www.google.com/schemas/sitemap-news/0.9/sitemap-news.xsd': stubSchema(
    'http://www.google.com/schemas/sitemap-news/0.9'
  ),
  // Like the real one, this doesn't compile without xml.xsd
  'http://www.w3.org/2002/08/xhtml/xhtml1-strict.xsd': stubSchema(
    'http://www.w3.org/1999/xhtml',
    `<import namespace="http://www.w3.org/XML/1998/namespace" schemaLocation="${XML_SCHEMA}"/><element name="link"><complexType><attribute ref="xml:lang"/></complexType></element>`
  ),
  [XML_SCHEMA]: stubSchema(
    'http://www.w3.org/XML/1998/namespace',
    '<attribute name="lang"/>'
  ),
};

/**
 * Write stubs of the schemas that xmllint downloads, and an XML catalog that
 * makes it read them from `dir`, so that a test needs no network.
 *
 * @param replace what to serve at an address in place of its stub, or null to
 * make that download fail
 * @returns the value to set the XML_CATALOG_FILES environment variable to
 */
export function writeSchemaCatalog(
  dir: string,
  replace: Record<string, string | null> = {}
): string {
  const entries = Object.entries({ ...STUB_SCHEMAS, ...replace }).map(
    ([address, content], i) => {
      const file = path.join(dir, `${i}.xsd`);
      if (content !== null) {
        fs.writeFileSync(file, content);
      }
      return `<system systemId="${address}" uri="${pathToFileURL(file)}"/>`;
    }
  );
  const catalog = path.join(dir, 'catalog.xml');
  fs.writeFileSync(
    catalog,
    `<catalog xmlns="urn:oasis:names:tc:entity:xmlns:xml:catalog">${entries.join('')}</catalog>`
  );
  return pathToFileURL(catalog).href;
}

export function truncateSync(file: string): fs.Stats {
  const tempFile = fs.openSync(file, 'w');
  fs.closeSync(tempFile);
  const stat = fs.statSync(file);
  return stat;
}

export function createCache(): { cacheFile: string; stat: fs.Stats } {
  const stat = truncateSync(CACHE_FILE);
  return {
    cacheFile: CACHE_FILE,
    stat,
  };
}

export function unlinkCache(): void {
  fs.unlinkSync(CACHE_FILE);
}
