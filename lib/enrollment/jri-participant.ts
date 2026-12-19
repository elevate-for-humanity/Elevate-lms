import { logger } from '@/lib/logger';
import type { SupabaseClient } from '@/lib/supabase';

/**
 * Automatic Job Ready Indy (JRI) participant registration.
 *
 * JRI participants are enrollments whose funding_source is 'jri' — that is
 * the definition the Admin JRI dashboard (apps/admin/app/jri/page.tsx) and
 * the JRI compliance reports (apps/admin/app/jri/reports/page.tsx) already
 * use. The participant registry itself lives in jri_participants, keyed by
 * (user_id, program title) — the same shape the manual Admin form writes
 * (apps/admin/app/jri/participants/new/page.tsx stores the program TITLE
 * string, and apps/admin/app/api/admin/jri/participants/route.ts inserts
 * { user_id, program, status, enrolled_at, employment_status }).
 *
 * Historically the registry row was only ever created by that manual form,
 * so jri_participants stayed empty even when JRI-funded enrollments
 * existed. ensureJriParticipantRegistration() closes that gap: every
 * enrollment write path calls it, and it creates the registry row when —
 * and only when — the enrollment is JRI-funded.
 *
 * Fail-safe by contract (owner rule: a side record must never block a
 * student): this helper NEVER throws and NEVER fails the enrollment. Any
 * failure is logged for follow-up and reported in the return value.
 */

export type JriParticipantRegistrationInput = {
  userId: string;
  programId: string;
  fundingSource?: string | null;
  enrollmentStatus?: string | null;
  enrolledAt?: string | null;
  employmentStatus?: string | null;
};

export type JriParticipantRegistrationResult = {
  registered: boolean;
  reason:
    | 'created'
    | 'already_registered'
    | 'not_jri'
    | 'program_title_missing'
    | 'lookup_failed'
    | 'insert_failed';
};

/** Canonical JRI funding marker — matches normalizeFundingSource() output. */
export function isJriFundingSource(value?: string | null): boolean {
  return (value ?? '').trim().toLowerCase() === 'jri';
}

/**
 * Map an enrollment status onto the jri_participants status vocabulary
 * (pending | active | completed | withdrawn — the values the manual Admin
 * form offers and the participants list renders).
 */
export function jriParticipantStatus(enrollmentStatus?: string | null): string {
  const s = (enrollmentStatus ?? '').trim().toLowerCase();
  if (['active', 'enrolled', 'in_progress', 'confirmed'].includes(s)) return 'active';
  if (s === 'completed') return 'completed';
  if (['withdrawn', 'cancelled', 'canceled'].includes(s)) return 'withdrawn';
  return 'pending';
}

export async function ensureJriParticipantRegistration(
  supabase: SupabaseClient,
  input: JriParticipantRegistrationInput,
): Promise<JriParticipantRegistrationResult> {
  if (!isJriFundingSource(input.fundingSource)) {
    return { registered: false, reason: 'not_jri' };
  }

  try {
    // jri_participants.program stores the program title (the manual form's
    // select submits programs.title), so resolve it from the program row.
    const { data: program, error: programError } = await supabase
      .from('programs')
      .select('title')
      .eq('id', input.programId)
      .maybeSingle();

    if (programError) {
      logger.warn(
        `[jri-participant] Program lookup failed for ${input.programId} (user ${input.userId}); registration deferred: ${programError.message}`,
      );
      return { registered: false, reason: 'lookup_failed' };
    }

    const programTitle = typeof program?.title === 'string' ? program.title.trim() : '';
    if (!programTitle) {
      logger.warn(
        `[jri-participant] No program title for ${input.programId} (user ${input.userId}); registration skipped`,
      );
      return { registered: false, reason: 'program_title_missing' };
    }

    // Idempotent: one registry row per (user_id, program title). The table
    // has no unique constraint on that pair, so check before inserting —
    // the same row the manual form would have created counts as registered.
    const { data: existing, error: existingError } = await supabase
      .from('jri_participants')
      .select('id')
      .eq('user_id', input.userId)
      .eq('program', programTitle)
      .maybeSingle();

    if (existingError) {
      logger.warn(
        `[jri-participant] Participant lookup failed for user ${input.userId} / "${programTitle}"; registration deferred: ${existingError.message}`,
      );
      return { registered: false, reason: 'lookup_failed' };
    }
    if (existing) {
      return { registered: false, reason: 'already_registered' };
    }

    const { error: insertError } = await supabase.from('jri_participants').insert({
      user_id: input.userId,
      program: programTitle,
      status: jriParticipantStatus(input.enrollmentStatus),
      enrolled_at: input.enrolledAt ?? new Date().toISOString(),
      employment_status: input.employmentStatus ?? null,
    });

    if (insertError) {
      logger.warn(
        `[jri-participant] Participant insert failed for user ${input.userId} / "${programTitle}" (enrollment unaffected): ${insertError.message}`,
      );
      return { registered: false, reason: 'insert_failed' };
    }

    logger.info(
      `[jri-participant] Registered JRI participant: user ${input.userId} in "${programTitle}"`,
    );
    return { registered: true, reason: 'created' };
  } catch (err) {
    // Never let registry bookkeeping break an enrollment.
    logger.warn('[jri-participant] Registration failed (enrollment unaffected):', err);
    return { registered: false, reason: 'insert_failed' };
  }
}
