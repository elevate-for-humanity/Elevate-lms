/**
 * Explicit engineering-repair filing intent for Studio chat.
 *
 * Filing a repair is a durable queue write, not a model answer: it must
 * never depend on the owned AI engine being reachable. This detector is
 * deliberately explicit — only an unambiguous filing command matches.
 * Ordinary discussion ("how would we fix…", "what's wrong with…") never
 * files anything.
 *
 * Recognised forms (goal = the repair description):
 *   /repair <goal>            /fix <goal>
 *   repair: <goal>            engineering repair: <goal>
 *   file|queue|open|create|submit [a|an|the] [paris|code] repair [:] <goal>
 *   file this|that [as] [a] repair …
 *
 * Returns the goal text, or null when the message is not a filing.
 */
export function extractEngineeringRepairGoal(text: string): string | null {
  const raw = String(text ?? '').trim();
  if (!raw) return null;

  const slash = /^\/(?:repair|fix)\s+([\s\S]+)$/i.exec(raw);
  if (slash) return slash[1].trim() || null;

  const labelled = /^(?:engineering\s+repair|code\s+repair|repair)\s*:\s*([\s\S]+)$/i.exec(raw);
  if (labelled) return labelled[1].trim() || null;

  const filing =
    /^(?:please\s+)?(?:file|queue|open|create|submit)\s+(?:a\s+|an\s+|the\s+)?(?:paris\s+|code\s+)?repair\b\s*:?\s*([\s\S]*)$/i.exec(
      raw,
    );
  if (filing) return filing[1].trim() || raw;

  const fileThis =
    /^(?:please\s+)?file\s+(?:this|that)\s+(?:as\s+)?(?:a\s+)?(?:paris\s+|code\s+)?repair\b\s*:?\s*([\s\S]*)$/i.exec(
      raw,
    );
  if (fileThis) return fileThis[1].trim() || raw;

  return null;
}

export function isEngineeringRepairRequest(text: string): boolean {
  return extractEngineeringRepairGoal(text) !== null;
}
