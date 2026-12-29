import type { NodeHandler, NodeRequest, Site } from './types.js';

const ORIGIN = 'http://localhost';
/** `new Request()` refuses these, and a site answers every method but GET and HEAD in the same way. */
const REFUSED = /^(?:CONNECT|TRACE|TRACK)$/i;

function toRequest({
  method = 'GET',
  url = '',
  originalUrl = url,
  headers,
}: NodeRequest & {
  /** Express removes the path that the handler is mounted on from `url`. */
  originalUrl?: string;
}): Request | undefined {
  // Joined, because new URL('//a/b', ORIGIN) is on the host a
  const address = URL.parse(
    originalUrl.startsWith('/') ? ORIGIN + originalUrl : originalUrl
  );
  if (!address) return undefined;
  const asked = headers['if-none-match'];
  return new Request(ORIGIN + address.pathname, {
    method: REFUSED.test(method) ? 'POST' : method,
    ...(asked !== undefined && { headers: { 'If-None-Match': String(asked) } }),
  });
}

/** Turns a site into a handler for `http.createServer()`, Express or Connect. */
export function nodeHandler(site: Site): NodeHandler {
  return async (req, res, next) => {
    let response: Response | undefined;
    let body: Uint8Array | undefined;
    try {
      const request = toRequest(req);
      response = request && (await site.fetch(request));
      body = response && new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (next) {
        next(error);
        return;
      }
      console.error(error);
      res.statusCode = 500;
      res.end();
      return;
    }
    const isMissing = !response || response.status === 404;
    if (isMissing && next) {
      next();
      return;
    }
    res.statusCode = response?.status ?? 404;
    response?.headers.forEach((value, name) => res.setHeader(name, value));
    if (body?.length) res.end(body);
    else res.end();
  };
}
