import type * as Built from 'sitemap/files';
import type * as Approved from '../../docs/design/v11/types/files.js';
import type { Same } from '../xml/signatures.types.ts';

const isApproved: {
  [Name in keyof typeof Approved]: Same<
    (typeof Built)[Name],
    (typeof Approved)[Name]
  >;
} = {
  serveSitemap: true,
  writeSitemap: true,
  writeSite: true,
  writeSiteIndex: true,
};
const areApproved: [
  Same<Built.Target, Approved.Target>,
  Same<Built.SplitOptions, Approved.SplitOptions>,
  Same<Built.WrittenFiles, Approved.WrittenFiles>,
  Same<Built.WrittenSitemap, Approved.WrittenSitemap>,
] = [true, true, true, true];

export { isApproved, areApproved };
