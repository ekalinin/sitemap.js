# Bundled schemas

`all.xsd` combines the schemas that `xmlLint()` and `sitemap --validate` use.
Every import and include is a relative path, because `xmllint` can't download
schemas since libxml2 2.15.

| File | Source | Changes |
| --- | --- | --- |
| `sitemap-image.xsd` | <http://www.google.com/schemas/sitemap-image/1.1/sitemap-image.xsd> | None |
| `sitemap-news.xsd` | <http://www.google.com/schemas/sitemap-news/0.9/sitemap-news.xsd> | None |
| `sitemap-video.xsd` | <http://www.google.com/schemas/sitemap-video/1.1/sitemap-video.xsd> | None |
| `xhtml1-strict.xsd` | <http://www.w3.org/2002/08/xhtml/xhtml1-strict.xsd> | Imports `./xml.xsd`, and has a note that says so |
| `xml.xsd` | <http://www.w3.org/2001/xml.xsd> | None |

These five files were downloaded on 2026-12-28. The MIT license of this package
doesn't cover them.

## Google schemas

Copyright 2010 Google Inc. All Rights Reserved.

## W3C schemas

This software or document includes material copied from or derived from
"XHTML 1.0 (Second Edition) Strict in XML Schema"
(<http://www.w3.org/2002/08/xhtml/xhtml1-strict.xsd>), Copyright © 1998-2002 W3C
(MIT, INRIA, Keio), and the schema document for the XML namespace
(<http://www.w3.org/2001/xml.xsd>), Copyright © World Wide Web Consortium.
<https://www.w3.org/copyright/software-license-2023/>

> This work is being provided by the copyright holders under the following
> license.
>
> **License**
>
> By obtaining and/or copying this work, you (the licensee) agree that you have
> read, understood, and will comply with the following terms and conditions.
>
> Permission to copy, modify, and distribute this work, with or without
> modification, for any purpose and without fee or royalty is hereby granted,
> provided that you include the following on ALL copies of the work or portions
> thereof, including modifications:
>
> - The full text of this NOTICE in a location viewable to users of the
>   redistributed or derivative work.
> - Any pre-existing intellectual property disclaimers, notices, or terms and
>   conditions. If none exist, the W3C software and document short notice should
>   be included.
> - Notice of any changes or modifications, through a copyright statement on the
>   new code or document such as "This software or document includes material
>   copied from or derived from [title and URI of the W3C document]. Copyright ©
>   [$year-of-document] World Wide Web Consortium.
>   https://www.w3.org/copyright/software-license-2023/"
>
> **Disclaimers**
>
> THIS WORK IS PROVIDED "AS IS," AND COPYRIGHT HOLDERS MAKE NO REPRESENTATIONS
> OR WARRANTIES, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO, WARRANTIES OF
> MERCHANTABILITY OR FITNESS FOR ANY PARTICULAR PURPOSE OR THAT THE USE OF THE
> SOFTWARE OR DOCUMENT WILL NOT INFRINGE ANY THIRD PARTY PATENTS, COPYRIGHTS,
> TRADEMARKS OR OTHER RIGHTS.
>
> COPYRIGHT HOLDERS WILL NOT BE LIABLE FOR ANY DIRECT, INDIRECT, SPECIAL OR
> CONSEQUENTIAL DAMAGES ARISING OUT OF ANY USE OF THE SOFTWARE OR DOCUMENT.
>
> The name and trademarks of copyright holders may NOT be used in advertising or
> publicity pertaining to the work without specific, written prior permission.
> Title to copyright in this work will at all times remain with copyright
> holders.
