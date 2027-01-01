const HASH_LENGTH = 16;

/** Weak, because a CDN that compresses the response keeps the tag. */
export const weakTag = (hash: string): string => `W/"${hash}"`;

export async function tagFor(
  content: Uint8Array<ArrayBuffer>
): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', content);
  return weakTag(
    Array.from(new Uint8Array(hash, 0, HASH_LENGTH), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('')
  );
}

/** Whether `If-None-Match` names the tag, or anything that exists. */
export function isKnown(
  header: string | null | undefined,
  tag: string
): boolean {
  if (!header) return false;
  if (header.trim() === '*') return true;
  const opaque = (one: string): string => one.replace(/^W\//, '');
  return (header.match(/(?:W\/)?"[^"]*"/g) ?? []).some(
    (one) => opaque(one) === opaque(tag)
  );
}
