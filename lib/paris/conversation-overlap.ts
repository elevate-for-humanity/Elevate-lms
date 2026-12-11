type Turn = { role: 'user' | 'assistant'; content: string };

function turnsEqual(a: Turn, b: Turn): boolean {
  return a.role === b.role && a.content === b.content;
}

/**
 * The largest overlap where the tail of `stored` equals the head of
 * `incoming` — i.e. the part of the client-carried history the server
 * already has. Returns how many leading incoming turns are already stored.
 */
export function storedOverlapCount(
  stored: readonly Turn[],
  incoming: readonly Turn[],
): number {
  const max = Math.min(stored.length, incoming.length);
  for (let k = max; k > 0; k--) {
    let matches = true;
    for (let i = 0; i < k; i++) {
      if (!turnsEqual(stored[stored.length - k + i], incoming[i])) {
        matches = false;
        break;
      }
    }
    if (matches) return k;
  }
  return 0;
}
