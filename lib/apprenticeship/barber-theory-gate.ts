import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readHoursPages } from './admin-hours';
import { approvedOjlHoursFromEntries, roundHours } from './hours-summary';
import { canonicalBeautyApprenticeshipSlug } from './beauty-payment-gate.mjs';

export const BARBER_THEORY_REQUIRED_HOURS = 200;
export const BARBER_PROGRAM_SLUG = 'barber-apprenticeship';

export type BarberTheoryGate = {
  applies: boolean;
  locked: boolean;
  requiredHours: number;
  approvedShopHours: number;
  remainingHours: number;
  programSlug: string | null;
};

export function isBarberProgramSlug(slug: string | null | undefined): boolean {
  return canonicalBeautyApprenticeshipSlug(slug) === BARBER_PROGRAM_SLUG;
}

/**
 * Elizabeth's barber design: the first 200 hours are hands-on in the host
 * shop; theory lessons open only after 200 approved shop (OJL) hours.
 * Verified transfer credit counts toward the 2,000-hour credited total, but
 * this gate is deliberately the approved shop-hours ledger the audit named.
 */
export function evaluateBarberTheoryGate(input: {
  programSlug: string | null | undefined;
  approvedShopHours: number;
}): BarberTheoryGate {
  const applies = isBarberProgramSlug(input.programSlug);
  const approvedShopHours = roundHours(Math.max(0, Number(input.approvedShopHours) || 0));
  return {
    applies,
    locked: applies && approvedShopHours < BARBER_THEORY_REQUIRED_HOURS,
    requiredHours: BARBER_THEORY_REQUIRED_HOURS,
    approvedShopHours,
    remainingHours: applies
      ? roundHours(Math.max(0, BARBER_THEORY_REQUIRED_HOURS - approvedShopHours))
      : 0,
    programSlug: input.programSlug ?? null,
  };
}

type HourEntryRow = {
  user_id: string | null;
  program_slug: string | null;
  status: string | null;
  source_type: string | null;
  accepted_hours: number | string | null;
  hours_claimed: number | string | null;
};

export async function loadBarberTheoryGate(
  db: SupabaseClient,
  input: { studentId: string; programSlug: string | null | undefined },
): Promise<BarberTheoryGate> {
  if (!isBarberProgramSlug(input.programSlug)) {
    return evaluateBarberTheoryGate({ programSlug: input.programSlug, approvedShopHours: 0 });
  }
  const entries = await readHoursPages<HourEntryRow>((from, to) =>
    db
      .from('hour_entries')
      .select('user_id,program_slug,status,source_type,accepted_hours,hours_claimed')
      .eq('user_id', input.studentId)
      .eq('status', 'approved')
      .order('id')
      .range(from, to),
  );
  return evaluateBarberTheoryGate({
    programSlug: input.programSlug,
    approvedShopHours: approvedOjlHoursFromEntries(entries, input.studentId, input.programSlug ?? undefined),
  });
}

const ACTIVE_STATUSES = new Set(['active', 'enrolled', 'in_progress', 'confirmed']);
const ACTIVE_STATES = new Set(['active', 'enrolled', 'onboarding', 'orientation', 'confirmed']);

/**
 * Course/lesson guard: only an actively enrolled barber apprentice is gated.
 * Admin preview, instructors, and non-barber learners return null upstream.
 */
export async function loadBarberTheoryGateForCourse(
  db: SupabaseClient,
  input: { userId: string; courseSlug: string | null | undefined },
): Promise<BarberTheoryGate | null> {
  if (!isBarberProgramSlug(input.courseSlug)) return null;
  const { data, error } = await db
    .from('program_enrollments')
    .select('user_id,student_id,program_slug,status,enrollment_state,revoked_at')
    .or(`user_id.eq.${input.userId},student_id.eq.${input.userId}`)
    .limit(100);
  if (error) throw new Error('BARBER_THEORY_GATE_UNAVAILABLE');
  const enrollment = (data ?? []).find(
    (row: any) =>
      !row.revoked_at &&
      isBarberProgramSlug(row.program_slug) &&
      ACTIVE_STATUSES.has(String(row.status || '').toLowerCase()) &&
      ACTIVE_STATES.has(String(row.enrollment_state || row.status || '').toLowerCase()),
  );
  if (!enrollment) return null;
  return loadBarberTheoryGate(db, {
    studentId: enrollment.user_id || enrollment.student_id || input.userId,
    programSlug: enrollment.program_slug,
  });
}
