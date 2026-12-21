/**
 * Seat-time gate policy for lesson completion (Elizabeth's approved policy,
 * Dec 18, 2026).
 *
 * - Apprentice / RTI-scoped lessons: the seat-time floor stays a GATE. A
 *   shortfall blocks completion with a 403 carrying the required and actual
 *   seconds, which the lesson client surfaces as a live remaining-time
 *   message.
 * - Non-apprentice self-paced lessons: a shortfall is NOT a dead end. The
 *   completion is recorded, and the shortfall is handed to PARIS as an
 *   audited exception (required vs actual seconds) through the platform's
 *   existing repair path — the learner is never blocked by the floor.
 */

export type SeatTimeGateDecision =
  | { outcome: 'satisfied' }
  | { outcome: 'blocked'; required: number; actual: number }
  | { outcome: 'exception'; required: number; actual: number };

export function decideSeatTimeGate(input: {
  apprenticeScoped: boolean;
  effectiveSeconds: number;
  minimumSeconds: number;
}): SeatTimeGateDecision {
  const actual = Math.max(0, Math.floor(input.effectiveSeconds));
  const required = Math.max(0, Math.floor(input.minimumSeconds));
  if (actual >= required) return { outcome: 'satisfied' };
  if (input.apprenticeScoped) return { outcome: 'blocked', required, actual };
  return { outcome: 'exception', required, actual };
}
