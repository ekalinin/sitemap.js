# Removing the trailing slash from the root URL

This project does not offer a way to write a site's root URL without its
trailing slash. Both `https://example.com` and `https://example.com/` are
written as `https://example.com/`.

## Why this is out of scope

The two forms are the same address. The library normalizes every page URL with
the standard `URL` class, which always gives a root URL the path `/`:

```js
new URL('https://example.com').href; // 'https://example.com/'
```

People ask for this because they expect the slash to affect SEO. Google's post
[To slash or not to slash](https://developers.google.com/search/blog/2010/04/to-slash-or-not-to-slash)
says that the root URL is equivalent with or without it. An option would add a
special case to URL handling without changing what a search engine sees.

This applies only to the root URL. For other paths, such as `/a` and `/a/`, the
library keeps the form that the caller passes.

## What would change this decision

A search engine that documents different treatment for the two forms of a root
URL.

## Prior requests

- #345: "How to remove trailing slash for base root sitemap in sitemapStream?"
- #374: "Add option for removing trailing slash from the root page"
- #403: "Add option for removing trailing slash from the root page"
