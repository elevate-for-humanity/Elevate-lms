/**
 * WorkOne external-access scope.
 *
 * WorkOne staff are trained on the Admin WorkOne dashboards
 * (/workone-queue, /referrals, /surveys/workone). They must only ever
 * see NEW students — people who start in January 2027 or later —
 * never the December-or-earlier backlog. (Elizabeth's rule, set
 * 2026-12-23: WorkOne access covers only students who start in
 * January; December and older are invisible to WorkOne.)
 *
 * There is no WorkOne-specific role, user, tenant, or referral-partner
 * linkage in the data (verified 2026-11-25: profiles have no 'workone'
 * role, workforce_referrals carry no WorkOne agency tagging), so the
 * scope is anchored to this access-start timestamp. Every WorkOne-facing
 * Admin query MUST filter `created_at >= WORKONE_ACCESS_START_ISO`.
 *
 * To move the start (e.g. include applicants from an earlier agreed
 * date), change this one constant — do not remove the filters.
 */
export const WORKONE_ACCESS_START_ISO = '2027-01-01T00:00:00.000Z';

/**
 * True when a record belongs to the WorkOne-visible set: created at or
 * after the access start. Every WorkOne-facing path — Admin queries AND
 * the external applicant-facing collection paths that create or expose
 * the records WorkOne acts on (handoff packet, progress form, funding
 * survey) — must apply this check to the APPLICATION's created_at, so a
 * pre-access application can never acquire a WorkOne-visible record
 * later (e.g. a progress row created in January for a December
 * application would otherwise pass a row-level created_at filter).
 * A missing/unparseable timestamp is out of scope (fail closed).
 */
export function isWorkOneInScope(createdAt: string | null | undefined): boolean {
  if (!createdAt) return false;
  const created = Date.parse(createdAt);
  return Number.isFinite(created) && created >= Date.parse(WORKONE_ACCESS_START_ISO);
}
