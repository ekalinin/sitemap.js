# How the design does against the users and constraints

This checks the [design](README.md) against each entry in [Users and constraints](../users-and-constraints.md). The result is 16 met, 22 partly met, 1 not met.

The Basis column says how I know:

- **Ran:** I ran it on the throwaway version or an earlier prototype, on one computer. Nothing ran on a real cloud service.
- **Typechecked:** the signatures and examples compile.
- **Designed:** the design says so, and nobody has tried it.

## Users

| ID | User | Verdict | Why | Basis |
| --- | --- | --- | --- | --- |
| U1 | Static site builder | Met | `writeSitemap()` or `sitemap build` fills a folder. A bad page stops the build, names itself and leaves the last build in place, also if you log problems | Ran |
| U2 | One-server app | Met | `serveSitemap()` is one call. It reads the table once for each refresh, and a failed refresh reaches `onRefreshError` | Ran |
| U3 | Replicated app | Partly | A page can't be missed or repeated between replicas. A replica with older data still gives an older answer | Ran |
| U4 | Serverless or edge app | Partly | A request reads one group and needs no disk. A sitemap of 5,000 pages took 6 ms of CPU time in the Workers runtime on an Apple computer. I haven't measured a real host | Designed |
| U5 | Large catalog exporter | Met | `writeSite()` holds one file at a time and can run again. Parallel jobs each write a share, and the index lists only what they wrote | Ran |
| U6 | Change publisher | Met | `apply()` rewrites only the files that hold the changed pages. A retry reports the same URLs again. This entry point would ship last | Ran |
| U7 | News publisher | Partly | A news sitemap has its own `maxAge`. Your query must leave out old articles. The library only warns about them | Ran |
| U8 | Media or multilingual site | Met | Videos, images, news and languages have types, and a problem names its field, such as `video[0].duration`. All 21,753 videos of the test data can be read and written back | Ran |
| U9 | Auditor or migrator | Partly | The reader reports bad values and pages without a URL, with their lines, and continues. A web page in place of a sitemap is an error. Broken XML ends the read at that point | Ran |
| U10 | Shell user | Met | The CLI passes the 13 jobs and the shell checks. A failed command in a pipe can no longer empty a sitemap | Ran |
| U11 | Stream integrator | Partly | Each step is a function for `pipeline()`. The v10 stream classes go away in v12, so their code changes once | Typechecked |
| U12 | Framework or plugin author | Partly | The sitemap calls of Astro, VitePress, Docusaurus and Gatsby give the same pages when rewritten with the new functions. Astro and Gatsby need `renderSitemap()` and `formatIndex()`, because `writeSitemap()` chooses the file names | Ran |

## The protocol and search engines

| ID | Constraint | Verdict | Why | Basis |
| --- | --- | --- | --- | --- |
| C1 | 50,000 URLs and 50 MB | Met | Lists are split at 45,000 pages or 50 MB, and anything else past a limit is an error that names the sitemap | Ran |
| C2 | Index limits | Met | The library never nests an index, and more than 50,000 sitemaps is an error | Ran |
| C3 | Folder coverage | Partly | The default is the root, which covers the site. For a folder, `needs` says `search-console`. Pages on another host get a warning. The library can't check what you submitted | Ran |
| C4 | Sitemaps beside their index | Met | They are always in the same folder | Ran |
| C5 | Another host needs `robots.txt` | Partly | `needs` says `robots.txt`, and `robotsTxt` is the line to add. The library doesn't check your live file | Ran |
| C6 | Accurate `lastmod` | Partly | The library never makes up a date for files and sites, and converts database dates. It can't tell if yours is right | Ran |
| C7 | News limits | Partly | More than 1,000 articles, or one older than two days, is a warning and not an error | Designed |
| C8 | Retired video and image fields | Partly | They have no types. The reader reports them and continues. That includes four image fields that Yandex still documents | Typechecked |

## Hosting

| ID | Constraint | Verdict | Why | Basis |
| --- | --- | --- | --- | --- |
| C9 | Lambda response size | Partly | 10,000 plain pages take about 1 MB. With seven images each, they take about 8 MB, which is over 6 MB. `maxBytes` finds that in a build | Designed |
| C10 | Vercel response size | Partly | The same, with a limit of 4.5 MB | Designed |
| C11 | Lambda freezes | Met | A site does no work after the response | Designed |
| C12 | Replicas differ | Partly | See U3 | Ran |
| C13 | Workers memory and CPU | Partly | A request holds one sitemap. In the Workers runtime on an Apple M5 Pro, 5,000 pages took 6.1 ms and 10,000 took 12.5 ms, so the default `size` is 5,000. Nobody has measured a real host, which may be slower | Ran |
| C14 | Workers I/O | Met | A site keeps nothing between requests | Designed |
| C15 | Upload length | Met | `write()` gets bytes, not a stream | Ran |
| C16 | Several writers | Partly | `Store.put()` fails if the object changed, and the library tries again. Eight writers and a `sync()` lost no pages in 20 runs. If the `sync()` data is older than the last change, it still removes that page | Ran |
| C17 | CDN copies of different ages | Partly | Mixed copies don't lose pages, because a page never changes sitemap. A change is still late until `maxAge` or a purge | Ran |
| C18 | No disk | Met | Only `dir`, `serveSitemap()` and `folderStore()` use one | Typechecked |

## Data

| ID | Constraint | Verdict | Why | Basis |
| --- | --- | --- | --- | --- |
| C19 | More pages than memory | Met | Builds and requests hold one sitemap. `sync()` holds the list and the published pages, 987 MB for 1,000,000 in one run, and `part` divides it | Ran |
| C20 | Reads cost money | Partly | One cold request reads one group, not the table. The index reads every ID once. Without a CDN, many requests read more rows than v10's saved copy: 416,700 against 100,000 in my test | Ran |
| C21 | Runs stop halfway | Partly | Files move into place at the end, the index is last, and every job can run again. If a `sync()` is stopped, nothing says which URLs it had changed | Ran |
| C22 | Mistakes in data | Met | A bad address stops the run unless you pass `skipInvalid`, and a bad value is left out. One bad row doesn't stop a build of many sitemaps. All addresses bad always stops it | Ran |
| C23 | Size varies with content | Partly | `writeSitemap()` splits by bytes. `byId()` counts IDs, so pages with many images need a smaller `size` | Ran |

## Teams

| ID | Constraint | Verdict | Why | Basis |
| --- | --- | --- | --- | --- |
| C24 | Other teams own services | Partly | `byId()` needs no new column, and freshness needs no purge. Serving from another host still needs somebody to edit `robots.txt` | Designed |
| C25 | Dependency reviews | Met | It needs the same two dependencies as v10 | Designed |
| C26 | Older Node.js and module formats | Not met | It needs Node.js 24 and ES modules. Node.js 22 loses support on 2027-04-30. Teams that can't move stay on v10 | Designed |
| C27 | Breaking upgrades | Partly | v11 only adds, in new entry points. v12 needs a new import for everyone and changes [some output](../../migrating.md) | Typechecked |
