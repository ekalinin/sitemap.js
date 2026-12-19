import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

let newHash;
let hash;

export async function loadHasher() {
  const { createHash } = await import('node:crypto');
  newHash = () => createHash('sha256');
  process.on('exit', (code) => {
    if (hash && code === 0) console.log(hash.digest('hex'));
  });
}

export function hashOutput(data) {
  if (newHash) (hash ??= newHash()).update(data);
}

export function hashItem(item) {
  if (newHash) hashOutput(JSON.stringify(item));
}

export async function hashFiles(dir) {
  if (!newHash) return;
  for (const name of (await readdir(dir)).sort()) {
    const data = await readFile(join(dir, name));
    hashOutput(name);
    hashOutput(name.endsWith('.gz') ? gunzipSync(data) : data);
  }
}
