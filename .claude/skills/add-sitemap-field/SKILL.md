---
name: add-sitemap-field
description: Steps for adding a field to sitemap items in sitemap.js. Use when adding or extending a video, image, news or <url>-level field.
---

# Add a field to sitemap items

For a video, image or news field:

1. In [lib/types.ts](../../../lib/types.ts), add the field to `VideoItemBase`, `Img` or `NewsItem`. Name an attribute after its element, such as `price:type`. For a new element, add its tag to `TagNames`.
2. Add a row to [lib/item-fields.ts](../../../lib/item-fields.ts), at the place where the element belongs in the XML. `npm run build` fails until the row fits the type.

For a field directly under `<url>`, the compiler finds no missing step:

1. In [lib/types.ts](../../../lib/types.ts), add the field to `SitemapItemBase` and its tag to `TagNames`.
2. Write it in `sitemapItemToXML` in [lib/sitemap-item-stream.ts](../../../lib/sitemap-item-stream.ts).
3. Read it in `onCharData` in [lib/sitemap-parser.ts](../../../lib/sitemap-parser.ts).

For every field:

1. If callers may pass another type, such as a boolean for yes or no, put each type in its own interface, such as `VideoItem` and `VideoItemLoose`, and convert the value in `normalizeURL` in [lib/utils.ts](../../../lib/utils.ts).
2. Report invalid values in `validateSMIOptions` in [lib/validation.ts](../../../lib/validation.ts). Put limits in [lib/constants.ts](../../../lib/constants.ts).
3. Add the field to `FIELDS` in the [round-trip check](../verify-sitemap-round-trip/SKILL.md), and run that check.
4. Add tests, and document the field in [api.md](../../../api.md) and [CHANGELOG.md](../../../CHANGELOG.md).
