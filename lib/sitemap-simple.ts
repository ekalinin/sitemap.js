import { SitemapAndIndexStream } from './sitemap-index-stream.js';
import { SitemapStream } from './sitemap-stream.js';
import {
  errorMessage,
  lineSeparatedURLsToSitemapOptions,
  openSitemapFile,
} from './utils.js';
import { DEFAULT_SITEMAP_ITEM_LIMIT } from './constants.js';
import { createGzip } from 'node:zlib';
import { createWriteStream, createReadStream, promises } from 'node:fs';
import { normalize, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { SimpleSitemapAndIndexOptions } from './types.js';
import { URL } from 'node:url';
import {
  validateURL,
  validatePath,
  validateLimit,
  validatePublicBasePath,
  validateXSLUrl,
} from './validation.js';

export type { SimpleSitemapAndIndexOptions };

/**
 * A simpler interface for creating sitemaps and indexes.
 * Automatically handles splitting large datasets into multiple sitemap files.
 *
 * @param options - Configuration options
 * @returns A promise that resolves when all sitemaps and the index are written
 * @throws {InvalidHostnameError} If hostname or sitemapHostname is invalid
 * @throws {InvalidPathError} If destinationDir contains path traversal
 * @throws {InvalidPublicBasePathError} If publicBasePath is invalid
 * @throws {InvalidLimitError} If limit is out of range
 * @throws {InvalidXSLUrlError} If xslUrl is invalid
 * @throws {Error} If sourceData type is not supported
 */
export const simpleSitemapAndIndex = async ({
  hostname,
  sitemapHostname = hostname, // if different
  sourceData,
  destinationDir,
  limit = DEFAULT_SITEMAP_ITEM_LIMIT,
  gzip = true,
  publicBasePath = './',
  xslUrl,
  logger,
}: SimpleSitemapAndIndexOptions): Promise<void> => {
  // Validate all inputs upfront
  validateURL(hostname, 'hostname');
  validateURL(sitemapHostname, 'sitemapHostname');
  validatePath(destinationDir, 'destinationDir');
  validateLimit(limit);
  validatePublicBasePath(publicBasePath);
  if (xslUrl) {
    validateXSLUrl(xslUrl);
  }

  // Create destination directory with error context
  try {
    await promises.mkdir(destinationDir, { recursive: true });
  } catch (err) {
    throw new Error(
      `Failed to create destination directory "${destinationDir}": ${errorMessage(err)}`,
      { cause: err }
    );
  }

  // Normalize publicBasePath (don't mutate the parameter)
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
          // Construct public path for the sitemap index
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
  // Handle different sourceData types with proper error handling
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
        createGzip(),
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
