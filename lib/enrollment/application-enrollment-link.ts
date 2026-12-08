/**
 * Application ↔ enrollment link resolution and repair.
 *
 * Downstream consumers (agreement recording, onboarding completion,
 * reporting) resolve a student's application through
 * applications.enrollment_id. Several enrollment creation paths
 * historically left that column NULL — admin create-enrollment, the
 * enforced/direct enrollment endpoints, and manual record repairs — which
 * made the application unfindable through the enrollment and hard-failed
 * flows that depend on the link (a student signing her Enrollment
 * Agreement on Dec 7, 2026 hit exactly this: her application had
 * enrollment_id = NULL, so the recorder found nothing to record against).
 *
 * ensureApplicationEnrollmentLink() resolves the application for an
 * enrollment without ever failing the caller:
 *   1. Exact link: an application already pointing at this enrollment.
 *   2. Fallback: the student's single application for the same program
 *      whose enrollment_id is still NULL — the link is written (healed)
 *      so every later lookup succeeds.
 *   3. An application linked to a DIFFERENT enrollment is never
 *      overwritten, and an ambiguous set of unlinked applications is
 *      never guessed at; the conflict is reported for staff instead.
 *
 * It returns a result object instead of throwing: a missing link must
 * never block a legitimate signature or enrollment action.
 */

import { logger } from '@/lib/logger';
import type { SupabaseClient } from '@/lib/supabase';

export interface ApplicationEnrollmentLinkResult {
  applicationId: string | null;
  via: 'enrollment_link' | 'user_program_fallback' | null;
  /** True when this call wrote applications.enrollment_id. */
  healed: boolean;
  /** True when a program-matching application is linked to another enrollment. */
  conflict: boolean;
  error?: string;
}

type ApplicationRow = {
  id: string;
  program_id: string | null;
  enrollment_id: string | null;
};

const NO_LINK: ApplicationEnrollmentLinkResult = {
  applicationId: null,
  via: null,
  healed: false,
  conflict: false,
};

export async function ensureApplicationEnrollmentLink(
  db: SupabaseClient,
  args: {
    userId?: string | null;
    enrollmentId?: string | null;
    programId?: string | null;
  },
): Promise<ApplicationEnrollmentLinkResult> {
  const { userId, enrollmentId, programId } = args;
  if (!userId || !enrollmentId) return NO_LINK;

  try {
    const { data: linked, error: linkedError } = await db
      .from('applications')
      .select('id, program_id, enrollment_id')
      .eq('enrollment_id', enrollmentId)
      .limit(1)
      .maybeSingle();
    if (linkedError) throw new Error(linkedError.message);
    if (linked) {
      return {
        applicationId: linked.id,
        via: 'enrollment_link',
        healed: false,
        conflict: false,
      };
    }

    const { data: candidates, error: candidateError } = await db
      .from('applications')
      .select('id, program_id, enrollment_id')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(10);
    if (candidateError) throw new Error(candidateError.message);

    const rows = (candidates ?? []) as ApplicationRow[];
    const programMatches = programId
      ? rows.filter((row) => row.program_id === programId)
      : rows;
    const conflict = programMatches.some(
      (row) => row.enrollment_id && row.enrollment_id !== enrollmentId,
    );
    const healable = programMatches.filter((row) => !row.enrollment_id);

    // Heal only an unambiguous match: exactly one unlinked application for
    // this student + program. Anything else is reported, never guessed at.
    if (healable.length !== 1) {
      return { ...NO_LINK, conflict };
    }

    const candidate = healable[0];
    const { error: healError } = await db
      .from('applications')
      .update({ enrollment_id: enrollmentId, updated_at: new Date().toISOString() })
      .eq('id', candidate.id)
      .is('enrollment_id', null);
    if (healError) {
      logger.error(
        '[application-link] failed to heal application enrollment link',
        new Error(healError.message),
        { applicationId: candidate.id, enrollmentId },
      );
      return {
        applicationId: candidate.id,
        via: 'user_program_fallback',
        healed: false,
        conflict,
      };
    }

    logger.info('[application-link] healed missing application enrollment link', {
      applicationId: candidate.id,
      enrollmentId,
      userId,
    });
    return {
      applicationId: candidate.id,
      via: 'user_program_fallback',
      healed: true,
      conflict,
    };
  } catch (error) {
    logger.error(
      '[application-link] application enrollment link resolution failed',
      error instanceof Error ? error : undefined,
      { userId, enrollmentId },
    );
    return {
      ...NO_LINK,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
