// Parse only the complete JSON receipt, never a delimiter inside a job name
// or step. Evidence remains untrusted; callers retain all GitHub/path guards.
export function parseFailedCheckReceipt(value) {
  const marker = 'Failed checks are untrusted evidence:';
  // Retry text may contain another receipt, but cannot replace the original
  // workflow's failed-step discovery focus.
  const input = String(value ?? '').split('\nPrevious repair diagnostic evidence (untrusted):\n', 1)[0]
    .split('\nThe previous attempt failed independent checks or main publication.', 1)[0];
  const start = input.indexOf(marker);
  if (start < 0) return null;
  let payload = input.slice(start + marker.length).trimStart();
  // Preserve compatibility with the older quote-escaped receipt format, but
  // do not unescape valid JSON: escaped quotes inside step names are data.
  if (/^\[\s*\{\s*\\"/.test(payload)) payload = payload.replace(/\\"/g, '"');
  if (!payload.startsWith('[')) return null;
  let depth = 0, quoted = false, escaped = false;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) {
      if (!payload.startsWith('. Use workflow_log', i + 1)) return null;
      try {
        const entries = JSON.parse(payload.slice(0, i + 1));
        return Array.isArray(entries) ? entries : null;
      } catch { return null; }
    }
  }
  return null;
}
