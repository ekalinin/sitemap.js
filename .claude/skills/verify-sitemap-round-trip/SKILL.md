---
name: verify-sitemap-round-trip
description: Exhaustively checks, within a bound, that SitemapStream and SitemapIndexStream write well-formed XML and that parseSitemap and parseSitemapIndex read back the same items, however the bytes are chunked. Use when changing XML escaping, item serialization, the sitemap or index parsers, character-data buffering, URL/date/number validation, length limits, xmlns or xslUrl options, or when upgrading sax.
---

# Verify the sitemap round trip

What the library writes must be XML that every reader accepts, and reading it back must return the items that were written. If that breaks, one bad character can make a search engine reject a whole file of up to 50,000 pages, or page data changes or disappears with no error.

[check.mjs](check.mjs) runs the compiled code, not a model of it. It writes items with the real streams, judges the XML with [strict-xml.mjs](strict-xml.mjs) (a strict reader that shares no code with `lib/` or `sax`), parses the XML with the real parsers, and compares the result with the input.

## Run the check

From the repository root, with dependencies installed:

```bash
npm run build && node .claude/skills/verify-sitemap-round-trip/check.mjs
```

The check reads `dist/`, so always build first. It needs only Node.js and takes a few seconds. `--code` skips the broken variants, and `--variants` runs only those.

| Exit code | Meaning |
| --- | --- |
| 0 | Every property holds and every broken variant is caught. |
| 1 | New violation, missed or stale variant, or a known finding that no longer occurs. |
| 2 | Only known findings. This is the expected result today. |

## Does my change need this check?

The check covers this code:

| Code | What it covers |
| --- | --- |
| [lib/sitemap-xml.ts](../../../lib/sitemap-xml.ts) | `text`, `otag`, `ctag`, and `element`. |
| [lib/item-fields.ts](../../../lib/item-fields.ts) | The tables of video, image, and news fields, which the writer and the parser both use. |
| [lib/sitemap-item-stream.ts](../../../lib/sitemap-item-stream.ts) | `sitemapItemToXML`. |
| [lib/sitemap-stream.ts](../../../lib/sitemap-stream.ts) | `SitemapStream`, `stylesheetInclude`, and `getURLSetNs`, including the namespaces that a `<url>` declares itself. |
| [lib/sitemap-index-stream.ts](../../../lib/sitemap-index-stream.ts) | `SitemapIndexStream`. The [verify-sitemap-rotation](../verify-sitemap-rotation/SKILL.md) skill covers `SitemapAndIndexStream`. |
| [lib/sax-parser-stream.ts](../../../lib/sax-parser-stream.ts), [lib/sitemap-parser.ts](../../../lib/sitemap-parser.ts), [lib/sitemap-index-parser.ts](../../../lib/sitemap-index-parser.ts) | Both parsers, up to the entry cap. |
| [lib/utils.ts](../../../lib/utils.ts) | `createCharDataBuffer`, and `normalizeURL` without `hostname`, `lastmodfile`, or `lastmodDateOnly`. |
| [lib/validation.ts](../../../lib/validation.ts), [lib/constants.ts](../../../lib/constants.ts) | `validateSMIOptions`, `validateURL`, `validateXSLUrl`, `validateCustomNamespaces`, the validators that the parsers use, the limits, `INVALID_XML_CHARS_REGEX`, and `NAMESPACES`. |
| `sax` 2.0.0 | As the parsers use it. |

Last confirmed against the code at commit `e29884e`. To see what changed since then:

```bash
git diff e29884e -- lib/sitemap-xml.ts lib/item-fields.ts lib/sitemap-item-stream.ts lib/sitemap-stream.ts lib/sitemap-index-stream.ts lib/sax-parser-stream.ts lib/sitemap-parser.ts lib/sitemap-index-parser.ts lib/utils.ts lib/validation.ts lib/constants.ts
```

Run `npm ls sax` to see the installed version of `sax`.

## Properties

| Name in the output | Promise | Harm if it breaks |
| --- | --- | --- |
| `well-formed` | If the writer reports no error at `ErrorLevel.THROW`, its output is well-formed XML with every namespace prefix declared. | Search engines reject the whole file. |
| `read-back` | Parsing that output returns the items that were written, and the writer accepts every valid item. | Page data changes or disappears with no error. |
| `any-chunks` | The parser returns the same items however the input is split into chunks. | Large files lose or corrupt data wherever a chunk happens to end. |

`expectedItem` in `check.mjs` lists the changes that the library makes on purpose, which don't count as violations: it normalizes URLs, writes dates as ISO 8601, turns booleans into `yes` and `no`, rounds `priority` to one decimal unless `fullPrecisionPriority` is set, removes characters that XML 1.0 forbids or discourages, and trims element text (see [ADR 0001](../../../docs/adr/0001-cdata-is-character-data.md)). Empty text reads back as a missing field.

## Inputs

| Group | What it tries |
| --- | --- |
| `text`, `attribute` | Every Unicode code point, including lone surrogates, and every string of 2 to 4 symbols from `SYMBOLS`, in the middle of an element's text or an attribute's value. For text, also every string of 1 or 2 symbols as the whole value. |
| `values` | Each field alone, with every value that `FIELDS` lists: all values of each enum, every video duration from 0 to 28800, every W3C date form, hostile text, and doubtful values that the writer must report or preserve. |
| `fields` | Every ordered pair of fields, in one element, in neighboring elements, and in neighboring items. Finds parser state that leaks. |
| `sizes` | Each limit, and one past it. |
| `options` | `xslUrl` and `xmlns.custom` with every character up to U+00FF and every string of 2 symbols, repeated and undeclared prefixes, and each on/off choice of the four built-in namespaces with an item that uses each one. |
| `index` | `SitemapIndexStream` and `parseSitemapIndex` with every string of 1 or 2 symbols in a URL, every W3C date form, and URL limits. |
| `chunks` | Four documents, one with every field and one with syntax that other tools write, split in two at every position and into chunks of 1 to 64. A short one is also split in three at every pair of positions. All as bytes and as strings. |

## Known findings

The current code breaks the properties in these ways. Each has an entry in `KNOWN_FINDINGS`.

| Finding | What happens |
| --- | --- |
| `SitemapStream` writes page URLs that are not valid Sitemap URLs | It writes `ftp:` and `mailto:` URLs, and URLs over 2,048 characters, with no error. The parser then returns an item with an empty `url`. `CONTEXT.md` says that one definition applies wherever a URL is read or written. |
| The parser drops dates that the writer accepts | `LIMITS.ISO_DATE_REGEX` rejects valid W3C dates with no day, no seconds, or a fraction that isn't 3 digits. The writer also accepts `yesterday`. Affects `expiration_date` and both `publication_date` fields. |
| The parser drops or cuts values over a limit that the writer does not check | A news title of 201 characters is written and then read back as empty. Also affects news names, image titles and captions, text over 65,536 characters, and the number of images, videos, and links. |
| The parser does not read `<expires>` | It reports `expires` as unhandled text. |
| The writer drops a video duration of 0 | The `duration` row in `lib/item-fields.ts` has `write: 'ifTruthy'`, which treats 0 as missing, though `isValidVideoDuration` accepts it. |
| The writer accepts video numbers that the parser reads as another number | A `view_count` of `1e21` reads back as 1, and 1.5 as 1. |
| Line breaks and tabs are written raw, so every XML reader changes them | XML readers turn `\r` into `\n`, and turn `\r`, `\n`, and tabs in attributes into spaces. Writing `&#13;`, `&#10;`, and `&#9;` would preserve them. |

A known finding hides other violations that match its `key`, and `text` and `attribute` skip longer strings that contain a string that already failed. When you fix a finding, delete its `KNOWN_FINDINGS` entry and its row here. If you find a bug that you can't fix yet, add both, with a `key` that matches as little as possible.

The `fields` group skips a field that fails by itself, and prints `SKIPPED`. Today that is only `expires`.

## Read a failure

A `FAIL` line reads `property | group | input`, and the next line says what went wrong.

1. Write the input in a scratch script with `new SitemapStream({ level: ErrorLevel.THROW })`, and look at the XML.
2. If the XML is wrong, the bug is in the writer, the validation, or the options. Run `xmllint --noout` on it, if you have that, for a second opinion on `well-formed`.
3. If the XML is right, the bug is in the parser.
4. If the XML and the parsed item are both right, the check is wrong. Fix `expectedItem` only for a change that the library documents, or `strict-xml.mjs` if it misjudges valid XML. It rejects valid syntax that the writer never emits: DOCTYPE, CDATA, comments, and most numeric references. Otherwise fix the code, not the check.

`MISSED` means the check no longer notices a deliberately broken variant, so a pass proves less than it claims. First make sure that the variant still changes behavior. `STALE` means a variant's `find` text no longer appears exactly once in the compiled file. Update `VARIANTS` to break the same step in the new code. `FIXED` means a known finding no longer occurs, so delete it.

## Update after an intended change

1. For a new item field, add a line to `FIELDS`. For a new limit, add one to `sizes`. For a new option that reaches the XML, add it to `options`.
2. If the library now changes a value on purpose, describe that in `expectedItem`.
3. If the change adds a step that a mistake could break, add a variant that breaks it.
4. Run the full check. Every variant must be `CAUGHT`.
5. Confirm that the tables above still describe the code, then replace both mentions of the commit in this file. Don't move the commit forward for any other reason.

## Scope

A pass covers the inputs listed above and nothing else. It isn't a proof for every string, item, or size. The check doesn't cover:

- `ErrorLevel.WARN` and `ErrorLevel.SILENT`, where invalid items are written on purpose.
- The entry cap, malformed or truncated input, and which errors and warnings the parsers report.
- `hostname`, `lastmodfile`, and `lastmodDateOnly`.
- XML from other tools, beyond the handwritten documents in `chunks`. Prefixes other than the usual ones are [issue 533](https://github.com/ekalinin/sitemap.js/issues/533).
- Whether the order and choice of elements match the schema. `npm run test:schema` checks that for one document.
- Interactions among three or more fields, and attributes set without the field that carries them, such as `price:currency` without `price`.
