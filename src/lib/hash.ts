/**
 * A small, synchronously available string hash.
 *
 * This replaces `node:crypto` in code that now runs in the browser. It is
 * used only for cache keys and React remount keys, never for security, so a
 * fast 64-bit FNV-style mix is enough and avoids making those call sites
 * async for `crypto.subtle`.
 */
export function hashString(value: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + index;
    h2 = Math.imul(h2, 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0")
  );
}
