/**
 * Stored quiz options sometimes carry their own letter prefix ("A. …")
 * from the source document, while renderers add their own marker — the
 * learner saw "A. A. …" (Dec 7, 2026 sweep, T5). Strip the stored prefix
 * ONLY when it matches the option's own position letter, so genuine
 * option text that merely starts with a different letter is untouched.
 */
export function stripStoredOptionPrefix(option: string, index: number): string {
  const letter = String.fromCharCode(65 + index);
  const match = option.match(new RegExp(`^\\s*${letter}[.)]\\s+`, 'i'));
  return match ? option.slice(match[0].length) : option;
}

export function stripStoredOptionPrefixes(options: string[]): string[] {
  return options.map((option, index) => stripStoredOptionPrefix(option, index));
}
