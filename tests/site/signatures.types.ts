import type * as Built from 'sitemap/site';
import type * as Approved from '../../docs/design/v11/types/site.js';
import type { Same } from '../xml/signatures.types.ts';

const isApproved: {
  [Name in keyof typeof Approved]: Same<
    (typeof Built)[Name],
    (typeof Approved)[Name]
  >;
} = { byId: true, defineSitemap: true, nodeHandler: true };

const areApproved: [
  Same<Built.IdGroup, Approved.IdGroup>,
  Same<Built.KeyedSitemap, Approved.KeyedSitemap>,
  Same<Built.ListedSitemap, Approved.ListedSitemap>,
  Same<Built.NodeHandler, Approved.NodeHandler>,
  Same<Built.NodeRequest, Approved.NodeRequest>,
  Same<Built.NodeResponse, Approved.NodeResponse>,
  Same<Built.Part, Approved.Part>,
  Same<Built.Site, Approved.Site>,
  Same<Built.SiteOptions, Approved.SiteOptions>,
  Same<Built.SitemapKey, Approved.SitemapKey>,
] = [true, true, true, true, true, true, true, true, true, true];

export { isApproved, areApproved };
