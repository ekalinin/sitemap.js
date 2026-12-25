# Mobile sitemap tag

This project does not write the `<mobile:mobile>` tag, in either Google's
original form or Baidu's extended form:

```xml
<mobile:mobile/>
<mobile:mobile type="mobile"/>
<mobile:mobile type="pc,mobile"/>
```

## Why this is out of scope

The library used to support Google's mobile sitemaps and dropped them in 5.0.0.
Google had removed the schema and all references to it, and the missing schema
broke validation. The tag still fails validation against the schema that this
project bundles, whichever namespace it uses.

Baidu's form adds a `type` attribute and uses its own namespace. During triage
in December 2026, we found it described only on third-party sites, with no
official Baidu documentation to build and test against.

The parser accepts a bare `<mobile:mobile/>` in Google's namespace, so that older
sitemaps still parse, but it doesn't return the tag.

## What would change this decision

Current, official documentation from a search engine that reads the tag.

## Related but separate

- Links to separate mobile pages, written as `xhtml:link` with a `media`
  attribute, are in scope. See #127.
- General support for custom elements is out of scope too. See
  [custom-elements.md](custom-elements.md).

## Prior requests

- #401: "add `<mobile:mobile type="pc,mobile"/>`"
