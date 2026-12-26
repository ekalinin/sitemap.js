import { SitemapAndIndexStream } from './sitemap-index-stream.js';
import { SitemapStream } from './sitemap-stream.js';
import {
  createGzipStreams,
  errorMessage,
  lineSeparatedURLsToSitemapOptions,
  openSitemapFile,
} from './utils.js';
import { DEFAULT_SITEMAP_ITEM_LIMIT } from './constants.js';
import { createWriteStream, createReadStream, promises } from 'node:fs';
import { normalize, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { SitemapItemLoose, Logger } from './types.js';
import { URL } from 'node:url';
import {
  validateURL,
  validateDestinationDir,
  validateLimit,
  validatePublicBasePath,
  validateXSLUrl,
} from './validation.js';

/**
 * Options for the simpleSitemapAndIndex function
 */
export interface SimpleSitemapAndIndexOptions {
  /**
   * The hostname for all URLs
   * Must be a valid http:// or https:// URL
   */
  hostname: string;
  /**
   * The hostname for the sitemaps if different than hostname
   * Must be a valid http:// or https:// URL
   */
  sitemapHostname?: string;
  /**
   * The urls you want to make a sitemap out of.
   * Can be an array of items, a file path string, a Readable stream, or an array of strings
   */
  sourceData: SitemapItemLoose[] | string | Readable | string[];
  /**
   * Where to write the sitemaps and index: an absolute path, or a path relative
   * to the working directory. Created if it doesn't exist.
   *
   * Security: this path is trusted, so absolute paths and `..` are allowed. If
   * any part of it comes from untrusted input, validate it before the call.
   */
  destinationDir: string;
  /**
   * Where the sitemaps are relative to the hostname. Defaults to root.
   * Must not contain path traversal sequences
   */
  publicBasePath?: string;
  /**
   * How many URLs to write before switching to a new file.
   * A new file is also started before the uncompressed XML exceeds 50 MB
   * (52,428,800 UTF-8 bytes), whichever comes first.
   * Must be between 1 and 50,000 per sitemaps.org spec
   * @default 45000
   */
  limit?: number;
  /**
   * Whether to compress the written files
   * @default true
   */
  gzip?: boolean;
  /**
   * Optional URL to an XSL stylesheet
   * Must be a valid http:// or https:// URL
   */
  xslUrl?: string;
  /**
   * Receives validation warnings from the sitemap and index streams.
   * Defaults to the console; pass `false` to silence.
   */
  logger?: Logger | false;
}

/**
 * A simpler interface for creating sitemaps and indexes.
 * Automatically splits large datasets into multiple sitemap files when either
 * the URL `limit` or the 50 MB (52,428,800 uncompressed UTF-8 bytes) limit is reached.
 *
 * @returns A promise that resolves when all sitemaps and the index are written
 * @throws {InvalidHostnameError} If hostname or sitemapHostname is invalid
 * @throws {InvalidPathError} If destinationDir is empty, isn't a string, or
 * contains a null byte
 * @throws {InvalidPublicBasePathError} If publicBasePath is invalid
 * @throws {InvalidLimitError} If limit is out of range
 * @throws {InvalidXSLUrlError} If xslUrl is invalid
 * @throws {Error} If sourceData type is not supported
 */
export const simpleSitemapAndIndex = async ({
  hostname,
  sitemapHostname = hostname,
  sourceData,
  destinationDir,
  limit = DEFAULT_SITEMAP_ITEM_LIMIT,
  gzip = true,
  publicBasePath = './',
  xslUrl,
  logger,
}: SimpleSitemapAndIndexOptions): Promise<void> => {
  validateURL(hostname, 'hostname');
  validateURL(sitemapHostname, 'sitemapHostname');
  validateDestinationDir(destinationDir);
  validateLimit(limit);
  validatePublicBasePath(publicBasePath);
  if (xslUrl) {
    validateXSLUrl(xslUrl);
  }

  try {
    await promises.mkdir(resolve(destinationDir), { recursive: true });
  } catch (err) {
    throw new Error(
      `Failed to create destination directory "${destinationDir}": ${errorMessage(err)}`,
      { cause: err }
    );
  }

  const normalizedPublicBasePath = publicBasePath.endsWith('/')
    ? publicBasePath
    : publicBasePath + '/';

  const sitemapAndIndexStream = new SitemapAndIndexStream({
    limit,
    logger,
    getSitemapStream: (i) =>
      openSitemapFile(i, new SitemapStream({ hostname, xslUrl, logger }), {
        destinationDir,
        gzip,
        toURL: (fileName) => {
          const publicPath = normalize(
            `${normalizedPublicBasePath}./${fileName}`
          );
          try {
            return new URL(publicPath, sitemapHostname).toString();
          } catch (err) {
            throw new Error(
              `Failed to construct sitemap URL for index ${i}: ${errorMessage(err)}`,
              { cause: err }
            );
          }
        },
        urlParamName: 'sitemap URL',
        onError: (err) => sitemapAndIndexStream.destroy(err),
      }),
  });
  let src: Readable;
  if (typeof sourceData === 'string') {
    try {
      src = lineSeparatedURLsToSitemapOptions(createReadStream(sourceData));
    } catch (err) {
      throw new Error(
        `Failed to read sourceData file "${sourceData}": ${errorMessage(err)}`,
        { cause: err }
      );
    }
  } else if (sourceData instanceof Readable) {
    src = sourceData;
  } else if (Array.isArray(sourceData)) {
    src = Readable.from(sourceData);
  } else {
    throw new Error(
      `Invalid sourceData type: expected array, string (file path), or Readable stream, got ${typeof sourceData}`
    );
  }

  const writePath = resolve(
    destinationDir,
    `./sitemap-index.xml${gzip ? '.gz' : ''}`
  );

  try {
    if (gzip) {
      return await pipeline(
        src,
        sitemapAndIndexStream,
        ...createGzipStreams(),
        createWriteStream(writePath)
      );
    } else {
      return await pipeline(
        src,
        sitemapAndIndexStream,
        createWriteStream(writePath)
      );
    }
  } catch (err) {
    throw new Error(`Failed to write sitemap files: ${errorMessage(err)}`, {
      cause: err,
    });
  }
};

export default simpleSitemapAndIndex;
