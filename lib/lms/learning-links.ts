/** Authored learning destinations only; never turn placeholders or executable URLs into links. */
export function learningHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const href = value.trim();
  if (!href || /[\s\\]/.test(href) || [...href].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return null;
  if (href.startsWith('/') && !href.startsWith('//')) return href;
  if (/^#[\w-]+$/.test(href)) return href;
  try {
    const url = new URL(href);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
      ? href : null;
  } catch {
    return null;
  }
}

export type LearningTextPart = { text: string; href?: string };

/** Keep ordinary directions as text. Link only an actual authored destination. */
export function learningTextParts(text: string): LearningTextPart[] {
  const parts: LearningTextPart[] = [];
  const pattern = /\[([^\]\n]+)\]\(((?:[^\s()]|\([^\s()]*\))+)\)|https?:\/\/[^\s<>"']+|\/(?:lms\/courses|workbooks|apprentice)(?=[/?#\s.,;:!?)<>"']|$)[^\s<>"']*/gi;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index!;
    // Avoid finding a valid-looking substring inside a different URL or word.
    if (index > 0 && /[\w/:@]/.test(text[index - 1])) continue;
    if (index > last) parts.push({ text: text.slice(last, index) });
    const token = match[0];
    let destination = match[2] ?? token;
    if (!match[2]) {
      destination = destination.replace(/[.,;:!?]+$/, '');
      // Keep balanced parentheses that are part of a URL, but not prose punctuation.
      while (destination.endsWith(')') && (destination.match(/\)/g)?.length ?? 0) > (destination.match(/\(/g)?.length ?? 0)) {
        destination = destination.slice(0, -1);
      }
    }
    const href = learningHref(destination);
    parts.push(href ? { text: match[1] ?? destination, href } : { text: token });
    if (!match[2] && destination.length < token.length) parts.push({ text: token.slice(destination.length) });
    last = index + token.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
