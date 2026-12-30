# The CLI in v11

This is the help text of each command in the [approved design](README.md). All of them are built except `sync`, which comes in v11.1. Until P11 of the [plan](plan.md), `sitemap --help` prints the help of v10. The old flags are in the [breaking changes](breaking-changes.md#cli).

```text
Usage: sitemap <command> [options] [file...]

One sitemap
  write  Turn a list of URLs into a sitemap, or join several
  read   Print each page as one line of JSON
  check  List the problems
  diff   Compare the pages of two sitemaps or lists

A whole site
  split  Turn a long list into sitemaps and an index
  sync   Make a folder of sitemaps match a list, and print what changed
  build  Write the sitemaps that sitemap.config.ts describes
  serve  Serve them on this computer

With no file, or when the file is -, a command reads standard input.
A list has a URL per line, or a URL, a tab and a date, or a JSON object.
Exit status: 0 fine, 1 a problem in the data or a difference, 2 couldn't run.

Run 'sitemap <command> --help' for its options.
```

## `write`

```text
Usage: sitemap write [options] [file...]

Turn a list of URLs into a sitemap, or join several.

  -H, --hostname     URL     The site, such as https://example.com. Entries can then be paths that start with /
  -o, --out          PATH    Write here, and only on success. A file for write, and a folder for the others
      --skip-invalid         Leave out bad lines and write the rest. Exits with 1 if there were any
      --gzip                 Compress the result

  echo https://example.com/new | sitemap write sitemap.xml - -o sitemap.xml
```

## `read`

```text
Usage: sitemap read [options] [file or URL...]

Print each page as one line of JSON.

  -f, --fields       LIST    Print these fields with tabs between them, such as url,lastmod

  sitemap read -f url,lastmod sitemap.xml | sort
```

## `check`

```text
Usage: sitemap check [options] [file...]

List the problems.

  -H, --hostname     URL     The site, such as https://example.com. Entries can then be paths that start with /
      --format       NAME    text, or github to mark lines in a pull request

  sitemap check -H https://example.com sitemap.xml
```

## `diff`

```text
Usage: sitemap diff OLD NEW

Compare the pages of two sitemaps or lists.

  sitemap diff old.xml new.xml
```

## `split`

```text
Usage: sitemap split [options] [file...]

Turn a long list into sitemaps and an index.

  -H, --hostname     URL     The site, such as https://example.com. Entries can then be paths that start with /
  -o, --out          PATH    Write here, and only on success. A file for write, and a folder for the others
      --base         URL     Where the files will be served, if not at the root of the site
      --limit        N       URLs per sitemap. The default is 45,000
      --gzip                 Compress the result

  sitemap split books.txt -H https://example.com -o public
```

## `sync`

```text
Usage: sitemap sync [options] [file...]

Make a folder of sitemaps match a list, and print what changed.

  -H, --hostname     URL     The site, such as https://example.com. Entries can then be paths that start with /
  -o, --out          PATH    Write here, and only on success. A file for write, and a folder for the others
      --base         URL     Where the files will be served, if not at the root of the site
  -n, --dry-run              Print what would change, and write nothing
      --allow-shrink         Allow it to remove more than half of the pages
      --take-over            Replace sitemaps that something else made, such as split

  sitemap sync books.txt -H https://example.com -o public -n
```

## `build`

```text
Usage: sitemap build [options]

Write the sitemaps that sitemap.config.ts describes.

  -c, --config       FILE    The default is sitemap.config.ts
  -o, --out          PATH    Write here, and only on success. A file for write, and a folder for the others
      --part         N/M     Do a share of the work, and print the files. Save that for --finish
      --finish               Write the index of the files that the parts printed. Give those lists as files or standard input

  sitemap build -o public
```

## `serve`

```text
Usage: sitemap serve [options]

Serve them on this computer.

  -c, --config       FILE    The default is sitemap.config.ts
  -p, --port         N       The default is 3000

  sitemap serve -p 8080
```
