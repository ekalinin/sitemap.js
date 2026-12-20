# Custom elements in sitemap entries

This project does not write elements outside the sitemap, image, video, news,
and `xhtml` vocabularies. `xmlns.custom` declares a namespace on `<urlset>`, but
`SitemapStream` ignores custom fields on an item.

## Why this is out of scope

The sitemap protocol allows custom elements, so this is a choice about what to
maintain. Built-in support would need a way to describe elements, attributes,
and nesting, along with escaping, name checks, and prefix checks. Only one
person had asked for it when we decided this in December 2026.

A subclass that overrides `_transform` can add custom elements. The reply on
#412 has a tested example. Callers must escape their own values.

## What would change this decision

Requests from several users with a specific consumer for their elements, or a
widely supported sitemap extension that the library doesn't cover.

## Prior requests

- #412: "Support for custom elements in SitemapStream"
