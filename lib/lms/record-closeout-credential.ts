/**
 * COMPLETION → CREDENTIAL PRODUCER (register #106 / #31 / #55)
 *
 * The program-holder closeout historically wrote only flags on the
 * program_enrollments row (status, completed_at, certificate_issued_at).
 * Every downstream consumer — the career plan (lib/career/plan.ts), the
 * credential surfaces, completion→career routing — reads the credential
 * tables instead, so a closed-out completer landed in Career Services
 * with zero credential rows and a guide whose first step told her to
 * upload the credential she had already earned (Crystal Simms, Dec 2026).
 *
 * This helper is the missing producer. After a closeout's enrollment
 * write succeeds, it records, in the same flow:
 *   1. the Elevate completion certificate (certificates) via the
 *      canonical, idempotent issueCertificate service;
 *   2. a learner_credentials row for each Elevate-issued institutional
 *      credential the program maps in program_credentials (external
 *      exam credentials are NEVER written here — they are earned via
 *      exam evidence and recorded when that evidence lands);
 *   3. the durable completion record (transcripts upsert), the same
 *      artifact lib/lms/completion-evaluator.ts writes on the admin
 *      completion path.
 *
 * Note on course_completions: that table carries no student or
 * enrollment columns and is referenced by no career code (0 rows ever);
 * it cannot hold a per-student completion event. The completion event
 * of record is the transcripts row + the certificates issuance row.
 *
 * The helper never throws: the closeout's own write has already
 * succeeded, so failures are returned in `errors` for the caller to log
 * at error level and surface in its response — never swallowed.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { issueCertificate } from '@/lib/certificates/issue-certificate';
import { logger } from '@/lib/logger';

export interface RecordCloseoutCredentialInput {
  enrollmentId: string;
  userId: string;
  programId: string;
  programName: string;
  studentName: string;
  studentEmail?: string;
  totalHours: number;
  /** yyyy-mm-dd */
  trainingEndDate: string;
  /** yyyy-mm-dd */
  certificateIssuedDate: string;
}

export interface RecordCloseoutCredentialResult {
  certificateId: string | null;
  certificateAlreadyIssued: boolean;
  learnerCredentialIds: string[];
  transcriptId: string | null;
  errors: string[];
}

const ELEVATE_ISSUING_AUTHORITY = 'Elevate for Humanity';

export async function recordCloseoutCredential(
  db: SupabaseClient,
  input: RecordCloseoutCredentialInput,
): Promise<RecordCloseoutCredentialResult> {
  const result: RecordCloseoutCredentialResult = {
    certificateId: null,
    certificateAlreadyIssued: false,
    learnerCredentialIds: [],
    transcriptId: null,
    errors: [],
  };
  const issuedAt = `${input.certificateIssuedDate}T12:00:00.000Z`;
  const completedAt = `${input.trainingEndDate}T12:00:00.000Z`;

  // 1. The completion certificate (idempotent — safe to re-run).
  try {
    const issued = await issueCertificate({
      supabase: db,
      enrollmentId: input.enrollmentId,
      studentId: input.userId,
      programId: input.programId,
      studentName: input.studentName,
      studentEmail: input.studentEmail,
      programName: input.programName,
      programHours: input.totalHours,
      issueDate: input.certificateIssuedDate,
      competencyEvidence: {
        completionVerifiedAt: new Date().toISOString(),
        completionMethod: 'program_holder_closeout',
      },
      metadata: { source: 'program_holder_closeout' },
    });
    if (issued.success && issued.certificate) {
      result.certificateId = issued.certificate.id;
      result.certificateAlreadyIssued = issued.alreadyIssued;
    } else {
      result.errors.push(`certificate issuance failed: ${issued.error || 'unknown error'}`);
    }
  } catch (error) {
    result.errors.push(
      `certificate issuance threw: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  // 2. Institutional credential records the closeout actually confers.
  //    Only Elevate-issued credentials mapped to the program qualify;
  //    external exam credentials (Certiport, ESCO, state licenses, …)
  //    are recorded from exam evidence, never from a closeout.
  try {
    const { data: mappings, error: mappingError } = await db
      .from('program_credentials')
      .select('credential_id, credential_registry!inner(name, issuing_authority)')
      .eq('program_id', input.programId);
    if (mappingError) throw mappingError;
    const institutional = (mappings ?? []).filter((row: any) => {
      const registry = Array.isArray(row.credential_registry)
        ? row.credential_registry[0]
        : row.credential_registry;
      return registry?.issuing_authority === ELEVATE_ISSUING_AUTHORITY;
    });
    for (const row of institutional) {
      const credentialId = row.credential_id as string;
      const { data: existing } = await db
        .from('learner_credentials')
        .select('id')
        .eq('learner_id', input.userId)
        .eq('credential_id', credentialId)
        .is('revoked_at', null)
        .limit(1);
      if (existing?.length) continue;
      const { data: inserted, error: insertError } = await db
        .from('learner_credentials')
        .insert({
          learner_id: input.userId,
          credential_id: credentialId,
          program_id: input.programId,
          issued_at: issuedAt,
          status: 'active',
          certifying_body: 'elevate',
          notes: `Institutional completion credential conferred by program-holder closeout on ${input.certificateIssuedDate}. Recorded by the completion producer (register #106).`,
          metadata: {
            source: 'program_holder_closeout',
            enrollment_id: input.enrollmentId,
          },
        })
        .select('id')
        .single();
      if (insertError) throw insertError;
      if (inserted?.id) result.learnerCredentialIds.push(inserted.id as string);
    }
  } catch (error) {
    result.errors.push(
      `learner credential write failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  // 3. The durable completion record (same artifact the admin
  //    completion path writes in completion-evaluator.ts).
  try {
    const { data: programCourses } = await db
      .from('program_courses')
      .select('course_id')
      .eq('program_id', input.programId);
    const courseIds = (programCourses ?? []).map((row: any) => row.course_id as string);
    let coursesCompleted = 0;
    if (courseIds.length) {
      const { count } = await db
        .from('course_enrollments')
        .select('id', { count: 'exact', head: true })
        .eq('student_id', input.userId)
        .eq('status', 'completed')
        .in('course_id', courseIds);
      coursesCompleted = count ?? 0;
    }
    const { data: transcript, error: transcriptError } = await db
      .from('transcripts')
      .upsert(
        {
          user_id: input.userId,
          program_enrollment_id: input.enrollmentId,
          program_id: input.programId,
          program_name: input.programName,
          completed_at: completedAt,
          total_hours: input.totalHours,
          courses_completed: coursesCompleted,
          certificate_id: result.certificateId,
        },
        { onConflict: 'user_id,program_enrollment_id', ignoreDuplicates: false },
      )
      .select('id')
      .single();
    if (transcriptError) throw transcriptError;
    result.transcriptId = (transcript?.id as string) ?? null;
  } catch (error) {
    result.errors.push(
      `transcript write failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (result.errors.length) {
    logger.error(
      '[record-closeout-credential] Completion recorded without full credential rows',
      new Error(result.errors.join('; ')),
      { enrollmentId: input.enrollmentId },
    );
  }
  return result;
}
