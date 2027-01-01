# Users and constraints

Who needs sitemaps, and what limits them. This file records what we found while exploring the problem. It doesn't describe, judge or recommend a design.

Refer to entries by ID, such as U4 or C12.

Last checked on 2026-12-27. Platform limits change, so open the linked source before you rely on a number.

## User archetypes

We inferred these from the project's documentation, examples and issues, and from common ways to host a site. Nobody has interviewed users or measured how common each one is, so the order isn't a ranking.

| ID | Archetype | Their data | Where it runs | What they need most |
| --- | --- | --- | --- | --- |
| U1 | **Static site builder** | A list of pages, known at build time | CI | Files in a folder, and to find out about bad data before release |
| U2 | **One-server app** | A database table | One long-running process | Little setup, and few database reads |
| U3 | **Replicated app** | A database that replicas read at slightly different times | Containers behind a load balancer or CDN | The same answer from every replica |
| U4 | **Serverless or edge app** | A database or API | Short-lived functions, such as Lambda, Vercel or Workers | A fast first response with little memory, and no reliance on a disk |
| U5 | **Large catalog exporter** | Hundreds of thousands of rows or more | A scheduled job that writes to object storage | Steady memory use, and runs that they can repeat after a failure |
| U6 | **Change publisher** | One page added, edited or removed at a time | A CMS hook or queue consumer | An update in proportion to the change, and to know which URLs changed |
| U7 | **News publisher** | Articles from the last two days | Any of the above | Fresh entries within minutes, and old articles that drop out |
| U8 | **Media or multilingual site** | Pages with videos, images or language versions | Any of the above | Correct details for each page, and clear errors when they're wrong |
| U9 | **Auditor or migrator** | Someone else's sitemaps, often imperfect | A script or notebook | To read whatever is there, and see where the problems are |
| U10 | **Shell user** | A text file of URLs | A terminal or CI step | Something that works with pipes and scripts |
| U11 | **Stream integrator** | Their own data streams | An existing codebase | Control over each step, and upgrades that don't break their code |
| U12 | **Framework or plugin author** | The pages and options of other people's sites | A build step or a server, inside a framework | To pass on their users' options, choose the file names, and upgrade without changing their users' output |

One person can be several of these. A shop can be U3 for its pages, U5 for its catalog and U7 for its blog.

### What tells them apart

1. **What starts the work?** A job (U1, U5, U10), a request (U2, U3, U4) or a change (U6).
2. **Where is the source of truth?** A list, a database, a CMS, or sitemaps that already exist.
3. **How many processes answer requests?** None, one or many.
4. **Can they fetch some of the pages without reading the rest?** A database with an index can. A text file can't.
5. **How soon must a change show up?** From minutes (U7) to the next release (U1).

## Constraints

The Basis column says how far to trust each entry:

- **Documented:** the linked source says so.
- **Measured:** we counted it locally.
- **Assumed:** likely, but nobody has checked.

### The sitemap protocol and search engines

| ID | Constraint | Basis |
| --- | --- | --- |
| C1 | A sitemap holds at most 50,000 URLs and 50 MB (52,428,800 bytes) before compression | Documented: [sitemaps.org protocol](https://www.sitemaps.org/protocol.html) |
| C2 | An index holds at most 50,000 sitemaps and can't list another index | Documented: [Google on index files](https://developers.google.com/search/docs/crawling-indexing/sitemaps/large-sitemaps) |
| C3 | A sitemap covers only pages in its own folder or below, unless it's submitted in Search Console | Documented: [Google on building a sitemap](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) |
| C4 | Sitemaps in an index must be in the index's folder or below | Documented: [Google on index files](https://developers.google.com/search/docs/crawling-indexing/sitemaps/large-sitemaps) |
| C5 | A sitemap on another host needs a `Sitemap:` line in the site's `robots.txt` | Documented: [sitemaps.org protocol](https://www.sitemaps.org/protocol.html) |
| C6 | Google uses `lastmod` only if it's consistently accurate, and ignores `priority` and `changefreq` | Documented: [Google on building a sitemap](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) |
| C7 | A news sitemap lists articles from the last two days, with at most 1,000 `news:news` tags | Documented: [Google on news sitemaps](https://developers.google.com/search/docs/crawling-indexing/sitemaps/news-sitemap) |
| C8 | Google retired some video fields in 2022, such as `price` and `category`, and the image fields `caption`, `title`, `geo_location` and `license`. Sites that still use them don't have to act. Yandex [still documents the four image fields](https://yandex.com/support/images/en/sitemap-images) | Documented: [Google's 2022 announcement](https://developers.google.com/search/blog/2022/05/spring-cleaning-sitemap-extensions) |

### Hosting

| ID | Constraint | Basis |
| --- | --- | --- |
| C9 | Lambda returns at most 6 MB, or 200 MB if it streams | Documented: [Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html) |
| C10 | Vercel returns at most 4.5 MB unless it streams | Documented: [Vercel limits](https://vercel.com/docs/functions/limitations) |
| C11 | Lambda freezes the process after the response. Unfinished work resumes only if the process is used again | Documented: [Lambda lifecycle](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html) |
| C12 | Replicas read data at different times, so two of them can answer from different versions of it | Assumed |
| C13 | Workers allow 128 MB per isolate, and 10 ms of CPU on the free plan | Documented: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) |
| C14 | On Workers, one request can't use another request's I/O | Documented: [Workers errors](https://developers.cloudflare.com/workers/observability/errors/) |
| C15 | S3 and R2 need to know an upload's length before it starts | Documented: [S3 errors](https://docs.aws.amazon.com/AmazonS3/latest/API/ErrorResponses.html), [R2 API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) |
| C16 | Several writers can update one object at once. S3 can refuse a write if the object has changed | Documented: [S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) |
| C17 | A CDN can hold files that were made at different times, and can deliver a change late | Assumed |
| C18 | Some hosts have no writable disk, or a small one | Assumed |

### Data

| ID | Constraint | Basis |
| --- | --- | --- |
| C19 | A site's list of pages can be larger than the memory available | Assumed |
| C20 | Every database read costs money and time | Assumed |
| C21 | A run can stop halfway, and an upload can fail | Assumed |
| C22 | Real data has mistakes, such as text that is too long, bad dates and missing URLs. In one sample of 21,753 pages, 459 had a video title over Google's 100 characters | Measured on `tests/mocks/perf-data.xml` |
| C23 | Size varies with content. 50,000 pages with only a URL and a date took about 5 MB of XML. With seven images each, they took about 41 MB | Measured with made-up pages |

### Teams

| ID | Constraint | Basis |
| --- | --- | --- |
| C24 | Another team may own the CDN, storage or database, so a developer may not be able to purge a cache, add a column or write to the database | Assumed |
| C25 | Companies review each dependency | Assumed |
| C26 | Some teams can't move to a new Node.js version or module format soon | Assumed |
| C27 | Upgrades that break existing code cost every user time | Assumed |

## Tensions

These needs and limits pull against each other. Different archetypes would settle them differently.

- **Fresh data and few reads:** showing each change at once means reading more often (C17, C20).
- **Strict and forgiving:** stopping on a mistake keeps it from search engines, and lets one bad row block every other update (C21, C22).
- **Small responses and few files:** smaller sitemaps fit more hosts, and there are more of them to track (C2, C9, C10).
- **Little setup and control:** U2 wants few decisions, and U11 wants to make all of them.

## Open questions

- Which archetypes are most common? Counted by downloads, U12 stands between the library and most users: in the week to 2026-12-28, `@astrojs/sitemap` had 7.5 million and `sitemap` had 9.6 million.
- How large are typical sites, and how often do their pages change?
- How much CPU does producing a full sitemap take (C13)?
- How often do crawlers request each sitemap?
- Which of the assumed constraints hold in practice?
