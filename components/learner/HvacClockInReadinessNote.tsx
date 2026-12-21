/**
 * Readiness note shown directly above the hands-on clock-in button.
 *
 * Copy directed by Elizabeth Greene on Dec 14, 2026: HVAC students must not
 * clock in until they are ready to begin hands-on training. Scoped to the
 * same program slugs the hands-on attendance API accepts
 * (apps/lms/app/api/attendance/hands-on/route.ts), so the note can never
 * appear for a non-HVAC enrollment.
 */
export const HVAC_HANDS_ON_PROGRAM_SLUGS = ['hvac-technician', 'hvac', 'hvac-epa-608'] as const;

export const HVAC_CLOCK_IN_READINESS_NOTE =
  'Please do not clock in until you are ready to begin your hands-on training. Clock in only when you are starting your training session.';

export function isHvacHandsOnProgramSlug(programSlug: string | null | undefined): boolean {
  return (
    typeof programSlug === 'string' &&
    (HVAC_HANDS_ON_PROGRAM_SLUGS as readonly string[]).includes(programSlug)
  );
}

export default function HvacClockInReadinessNote({
  programSlug,
}: {
  programSlug?: string | null;
}) {
  if (!isHvacHandsOnProgramSlug(programSlug)) return null;
  return (
    <p
      role="note"
      className="my-3 rounded-lg border border-amber-300 bg-amber-50 p-3 font-semibold text-amber-950"
    >
      {HVAC_CLOCK_IN_READINESS_NOTE}
    </p>
  );
}
