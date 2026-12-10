import { PARIS_IDENTITY } from '@/lib/ai/paris-identity';

/** Ordinary combined PARIS chat remains a single response. Deliberation is an explicit operation. */
export function isOwnedTeamReviewRequest(text: string): boolean {
  const command = text.trim();
  if (/^\/team(?:\s|$)/i.test(command)) return true;
  const words = command.replace(/^(?:(?:please|can you|could you|would you)\s+)+/i, '');
  if (
    /^(?:ask|consult|have|use|bring in|convene)\s+(?:the\s+)?(?:whole\s+)?(?:owned|internal)\s+(?:AI\s+)?team\b/i.test(
      words,
    )
  )
    return true;
  if (
    /^(?:ask|consult|have|use|convene)\s+all four\s+(?:(?:owned|internal|PARIS)\s+)+(?:AI\s+)?(?:roles|specialists|assistants)\b/i.test(
      words,
    )
  )
    return true;
  const named =
    /^(?:ask|consult|have|use|convene)\s+((?:(?:PARIS|ELLIE|LIZZY|ZORA)\b(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*[&+]\s*)){3}(?:PARIS|ELLIE|LIZZY|ZORA))\b/i.exec(
      words,
    );
  const names = named?.[1]?.toUpperCase().match(/\b(?:PARIS|ELLIE|LIZZY|ZORA)\b/g) ?? [];
  return new Set(names).size === PARIS_IDENTITY.combinedFrom.length;
}
