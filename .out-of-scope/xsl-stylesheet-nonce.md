# Nonce on the XSL stylesheet instruction

This project does not write a Content Security Policy (CSP) nonce on the
`xml-stylesheet` instruction that the `xslUrl` option produces:

```xml
<?xml-stylesheet type="text/xsl" href="https://example.com/sitemap.xsl" nonce="..."?>
```

## Why this is out of scope

During triage in December 2026, we found no evidence that any browser honors a
nonce on this instruction. The documentation we found covers nonces only for
`<script>` and `<style>` elements. We didn't test this in a browser.

Browsers are also dropping the underlying feature. Chrome scheduled the removal
of XSLT, including this instruction, for November 2026. Its
[XSLT deprecation page](https://developer.chrome.com/docs/web-platform/deprecating-xslt)
says that Firefox and WebKit plan to remove it too.

Sites that still need the stylesheet can send a separate CSP for the sitemap
URL, without `strict-dynamic`.

## What would change this decision

A browser that documents nonce support for `xml-stylesheet` and plans to keep
XSLT.

## Prior requests

- #390: "XSLT nonce"
