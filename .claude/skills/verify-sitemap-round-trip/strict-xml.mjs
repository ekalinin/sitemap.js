// A small, strict reader for the XML that this library writes. It shares no
// code with lib/ or sax, so it can judge both. It accepts less than XML 1.0
// allows (no DOCTYPE, CDATA, or comments, because the writer never emits
// them), and throws on anything that isn't well-formed or that uses an
// undeclared or repeated namespace prefix.

// https://www.w3.org/TR/xml/#charsets
const notChar = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const badReference =
  /&(?!(?:amp|lt|gt|apos|quot|#(?:9|10|13)|#x(?:9|[aAdD]));)/;
const declaration = '<?xml version="1.0" encoding="UTF-8"?>';
const name = '[A-Za-z_][\\w.-]*(?::[A-Za-z_][\\w.-]*)?';
const token = new RegExp(
  `<(/?)(${name})((?:\\s+${name}="[^"<]*")*)\\s*(/?)>|([^<]+)`,
  'y'
);
const stylesheet = /<\?xml-stylesheet(?:\s+[a-z]+="[^"<]*")+\?>/y;
const attribute = new RegExp(`(${name})="([^"]*)"`, 'g');

/** Throws an Error that says what is wrong unless `bytes` is well-formed. */
export function assertWellFormed(bytes) {
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const fail = (what, at) => {
    const near = JSON.stringify(xml.slice(Math.max(0, at - 30), at + 30));
    throw new Error(`${what} near ${near}`);
  };

  const bad = notChar.exec(xml);
  if (bad) fail('character that XML does not allow', bad.index);
  const ref = badReference.exec(xml);
  if (ref) fail('"&" that does not start a known reference', ref.index);
  if (!xml.startsWith(declaration)) fail('missing XML declaration', 0);

  let at = declaration.length;
  stylesheet.lastIndex = at;
  if (stylesheet.test(xml)) at = stylesheet.lastIndex;

  const open = []; // [tag name, prefixes in scope]
  let rootSeen = false;
  while (at < xml.length) {
    token.lastIndex = at;
    const m = token.exec(xml);
    if (!m) fail('markup that is not a tag', at);
    const [, closing, tag, attrs, selfClosing, text] = m;
    if (text !== undefined) {
      if (!open.length) fail('text outside the root element', at);
      if (text.includes(']]>')) fail('"]]>" in text', at);
    } else if (closing) {
      if (attrs || selfClosing) fail('malformed closing tag', at);
      if (open.pop()?.[0] !== tag) fail(`</${tag}> closes nothing`, at);
    } else {
      if (!open.length && rootSeen) fail('second root element', at);
      rootSeen = true;
      let prefixes = open.at(-1)?.[1] ?? new Set(['xml']);
      const names = [];
      if (attrs) {
        for (const [, attr] of attrs.matchAll(attribute)) {
          if (names.includes(attr)) fail(`repeated attribute ${attr}`, at);
          names.push(attr);
          if (attr.startsWith('xmlns:')) {
            prefixes = new Set(prefixes).add(attr.slice(6));
          }
        }
      }
      for (const used of [tag, ...names]) {
        const [prefix, local] = used.split(':');
        if (local && prefix !== 'xmlns' && !prefixes.has(prefix)) {
          fail(`undeclared namespace prefix "${prefix}"`, at);
        }
      }
      if (!selfClosing) open.push([tag, prefixes]);
    }
    at = token.lastIndex;
  }
  if (!rootSeen || open.length) fail('unclosed element', xml.length);
}
