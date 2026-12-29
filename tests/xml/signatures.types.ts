import type * as Built from 'sitemap/xml';
import type * as Approved from '../../docs/design/v11/types/xml.js';

export type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

const canFail: Same<{ a: string }, { a?: string }> = false;

const isApproved: {
  [
    Name in keyof Pick<
      typeof Approved,
      | 'formatSitemap'
      | 'formatIndex'
      | 'renderSitemap'
      | 'readSitemap'
      | 'readIndex'
      | 'readSet'
      | 'readLines'
    >
  ]: Same<(typeof Built)[Name], (typeof Approved)[Name]>;
} = {
  formatSitemap: true,
  formatIndex: true,
  renderSitemap: true,
  readSitemap: true,
  readIndex: true,
  readSet: true,
  readLines: true,
};

const areApproved: [
  Same<Built.DateInput, Approved.DateInput>,
  Same<Built.Entries, Approved.Entries>,
  Same<Built.FormatOptions, Approved.FormatOptions>,
  Same<Built.Img, Approved.Img>,
  Same<Built.Issue, Approved.Issue>,
  Same<Built.Link, Approved.Link>,
  Same<Built.News, Approved.News>,
  Same<Built.OneOrMany<string>, Approved.OneOrMany<string>>,
  Same<Built.ParsedUrl, Approved.ParsedUrl>,
  Same<Built.ParsedVideo, Approved.ParsedVideo>,
  Same<Built.ReadOptions, Approved.ReadOptions>,
  Same<Built.Rule<'a'>, Approved.Rule<'a'>>,
  Same<Built.SetOptions, Approved.SetOptions>,
  Same<Built.SharedOptions, Approved.SharedOptions>,
  Same<Built.SitemapEntry, Approved.SitemapEntry>,
  Same<Built.SitemapRef, Approved.SitemapRef>,
  Same<Built.SitemapUrl, Approved.SitemapUrl>,
  Same<Built.Source, Approved.Source>,
  Same<Built.Submission, Approved.Submission>,
  Same<Built.Video, Approved.Video>,
] = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
];

export { canFail, isApproved, areApproved };
