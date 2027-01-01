/*!
 * Sitemap
 * Copyright(c) 2011 Eugene Kalinin
 * MIT Licensed
 */

import { TagNames, IndexTagNames, type StringObj } from './types.js';
import { INVALID_XML_CHARS_REGEX } from './constants.js';
import { validateAttributeName } from './validation.js';

const amp = /&/g;
const lt = /</g;
const gt = />/g;
const apos = /'/g;
const quot = /"/g;
// XML readers turn a raw CR (or CRLF) into LF everywhere, and a raw tab, LF or
// CR in an attribute value into a space. Character references survive both.
const cr = /\r/g;
const attrWhitespace = /[\t\n\r]/g;
// Most strings need no escaping, and one check costs less than looking for each character
const needsWorkInText = /[^ -%'-;=?-~]/;
const needsWorkInAttribute = /[^ !#-%(-;=?-~]/;
const charRef = (c: string): string => `&#x${c.charCodeAt(0).toString(16)};`;

export function text(txt: string): string {
  if (typeof txt !== 'string') {
    throw new TypeError(
      `text() requires a string, received ${typeof txt}: ${String(txt)}`
    );
  }

  if (!needsWorkInText.test(txt)) return txt;
  return txt
    .replace(amp, '&amp;')
    .replace(lt, '&lt;')
    .replace(gt, '&gt;')
    .replace(cr, charRef)
    .replace(INVALID_XML_CHARS_REGEX, '');
}

export function otag(
  nodeName: TagNames | IndexTagNames,
  attrs?: StringObj,
  selfClose = false
): string {
  if (typeof nodeName !== 'string') {
    throw new TypeError(
      `otag() nodeName must be a string, received ${typeof nodeName}: ${String(nodeName)}`
    );
  }

  let attrstr = '';
  for (const k in attrs) {
    validateAttributeName(k);

    const attrValue = attrs[k];
    if (typeof attrValue !== 'string') {
      throw new TypeError(
        `otag() attribute "${k}" value must be a string, received ${typeof attrValue}: ${String(attrValue)}`
      );
    }

    if (!needsWorkInAttribute.test(attrValue)) {
      attrstr += ` ${k}="${attrValue}"`;
      continue;
    }
    const val = attrValue
      .replace(amp, '&amp;')
      .replace(lt, '&lt;')
      .replace(gt, '&gt;')
      .replace(apos, '&apos;')
      .replace(quot, '&quot;')
      .replace(attrWhitespace, charRef)
      .replace(INVALID_XML_CHARS_REGEX, '');

    attrstr += ` ${k}="${val}"`;
  }

  return `<${nodeName}${attrstr}${selfClose ? '/' : ''}>`;
}

export function ctag(nodeName: TagNames | IndexTagNames): string {
  if (typeof nodeName !== 'string') {
    throw new TypeError(
      `ctag() nodeName must be a string, received ${typeof nodeName}: ${String(nodeName)}`
    );
  }

  return `</${nodeName}>`;
}

export function element(
  nodeName: TagNames,
  attrs: StringObj,
  innerText: string
): string;
export function element(
  nodeName: TagNames | IndexTagNames,
  innerText: string
): string;
export function element(nodeName: TagNames, attrs: StringObj): string;
export function element(
  nodeName: TagNames | IndexTagNames,
  attrs: string | StringObj,
  innerText?: string
): string {
  if (typeof attrs === 'string') {
    return otag(nodeName) + text(attrs) + ctag(nodeName);
  } else if (innerText !== undefined) {
    return otag(nodeName, attrs) + text(innerText) + ctag(nodeName);
  } else {
    return otag(nodeName, attrs, true);
  }
}
