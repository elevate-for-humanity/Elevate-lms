/**
 * End-of-week holder digest — server run (Phase 4 I/O side).
 *
 * The pure computation lives in weekly-digest.ts; this module loads each
 * active holder's roster progress and enqueues ONE digest per holder on
 * the EXISTING notification stack — no direct SMTP, no new plumbing:
 *   - in-app: a row in `notifications` (the table
 *     lib/notifications/notification-system.ts writes), addressed to the
 *     holder's auth user id;
 *   - email: a row in `notification_outbox` with template_key
 *     'holder_weekly_digest', drained by processNotificationQueue
 *     (lib/notifications/processor.ts) via the process-notifications
 *     cron — the exact enqueue shape portal-completion-reminders uses,
 *     including the sha256 `notification_key` upsert with
 *     ignoreDuplicates against the unique index from migration
 *     20261010065105_notification_delivery_claims.sql.
 *
 * Roster loading reuses the Phase 2/3 loader
 * (loadHolderStudentLessonDetails from workspace.ts) with an admin
 * client, scoped per holder to that holder's own enrollments: the
 * enrollment rows themselves carry program_holder_id, so holder scoping
 * is intrinsic to the query and the full workspace loader (25+ query
 * groups, QuickBooks reconciliation, geocoding) is unnecessary weight
 * for a weekly batch over every holder.
 *
 * Preferences: the holder's notification_preferences row is read by
 * holder user id. The only holder-facing email toggle that exists is
 * email_course_updates ("Email me about new enrollments", written by
 * /api/program-holder/notification-preferences) — no existing producer
 * gates a digest on a dedicated digest preference, so an explicit
 * email_course_updates === false suppresses the EMAIL only; the in-app
 * notification still lands (portal-completion-reminders follows the
 * same explicit-false-suppresses-email shape). A dedicated weekly-digest
 * preference toggle is a follow-up, not invented here.
 *
 * Idempotency: digestPeriodKey(holder, today) (calendar-week Monday)
 * keys both channels — the in-app insert is preceded by an existence
 * check on metadata.digest_key, and the email upsert ignores duplicates
 * on notification_key. Running the cron twice in the same week sends
 * nothing twice.
 *
 * No student data is written anywhere; the only writes are the two
 * notification rows addressed to the holder.
 */

import { createHash } from 'node:crypto';
import { logger } from '@/lib/logger';
import { loadHolderStudentLessonDetails } from './workspace';
import {
  buildHolderWeeklyDigest,
  digestPeriodKey,
  digestSubject,
  renderWeeklyDigestHtml,
  renderWeeklyDigestText,
  type DigestStudentInput,
} from './weekly-digest';

export type HolderDigestRunResult = {
  holdersConsidered: number;
  digestsQueued: number;
  emailsQueued: number;
  inAppQueued: number;
  duplicatesSkipped: number;
  emailSuppressedByPreference: number;
  studentsWithIncomplete: number;
};

const ACTIVE_ENROLLMENT_STATUSES = ['active', 'enrolled', 'in_progress', 'funded'];
const ACTIVE_HOLDER_STATUSES = ['approved', 'active', 'approved_pending_mou'];
const STUDENTS_URL = 'https://app.elevateforhumanity.org/program-holder/students';

export async function runHolderWeeklyDigests(
  db: any,
  today: string,
): Promise<HolderDigestRunResult> {
  const result: HolderDigestRunResult = {
    holdersConsidered: 0,
    digestsQueued: 0,
    emailsQueued: 0,
    inAppQueued: 0,
    duplicatesSkipped: 0,
    emailSuppressedByPreference: 0,
    studentsWithIncomplete: 0,
  };

  const { data: holders, error: holdersError } = await db
    .from('program_holders')
    .select('id,user_id,name,organization_name,contact_name,contact_email,status')
    .in('status', ACTIVE_HOLDER_STATUSES);
  if (holdersError) throw new Error('Holder weekly digest: holders could not load.');
  result.holdersConsidered = (holders ?? []).length;

  for (const holder of holders ?? []) {
    try {
      await runForHolder(db, holder, today, result);
    } catch {
      // One holder's bad data must not starve every other holder's digest.
      logger.error('HOLDER_WEEKLY_DIGEST_HOLDER_FAILED', { holderId: holder.id });
    }
  }
  return result;
}

async function runForHolder(
  db: any,
  holder: any,
  today: string,
  result: HolderDigestRunResult,
): Promise<void> {
  const { data: enrollments, error: enrollmentsError } = await db
    .from('program_enrollments')
    .select(
      'id,user_id,student_id,program_holder_id,full_name,status,program_id,course_id,start_date,created_at,training_start_date',
    )
    .eq('program_holder_id', holder.id)
    .is('revoked_at', null)
    // A finished student is never "behind": exclude enrollments whose
    // completion is already recorded even when the status column still
    // lags at an active value (2026-12-23 fix — a holder received a
    // "lessons not completed" digest entry for a student whose
    // completion_date was set a week earlier).
    .is('completion_date', null)
    .is('completed_at', null)
    .in('status', ACTIVE_ENROLLMENT_STATUSES)
    .order('enrolled_at', { ascending: false });
  if (enrollmentsError) throw new Error('Holder weekly digest: enrollments could not load.');
  const roster: any[] = enrollments ?? [];
  if (!roster.length) return;

  const programIds: string[] = [
    ...new Set(
      roster
        .map((row: any) => row.program_id)
        .filter((value: unknown): value is string => typeof value === 'string' && value.length > 0),
    ),
  ];
  const details = await loadHolderStudentLessonDetails(db, roster, programIds, [holder.id]);

  const students: DigestStudentInput[] = [];
  for (const enrollment of roster) {
    const detail = details[enrollment.id];
    if (!detail) continue;
    students.push({
      enrollmentId: enrollment.id,
      studentName: enrollment.full_name?.trim() || 'Student',
      detail,
      pace: detail.pace,
    });
  }

  const holderName = holder.contact_name || holder.name || holder.organization_name || 'Program Holder';
  const digest = buildHolderWeeklyDigest({ holderId: holder.id, holderName, students });
  if (!digest.hasIncomplete) return;
  result.studentsWithIncomplete += digest.students.length;

  const periodKey = digestPeriodKey(holder.id, today);
  const subject = digestSubject(digest);
  const text = renderWeeklyDigestText(digest);
  const html = renderWeeklyDigestHtml(digest);
  let queuedThisHolder = false;

  // In-app copy on the existing `notifications` table.
  if (holder.user_id) {
    const { data: existing, error: existingError } = await db
      .from('notifications')
      .select('id')
      .eq('user_id', holder.user_id)
      .contains('metadata', { digest_key: periodKey })
      .limit(1);
    if (existingError) throw new Error('Holder weekly digest: dedupe check failed.');
    if (existing?.length) {
      result.duplicatesSkipped += 1;
    } else {
      const { error: insertError } = await db.from('notifications').insert({
        user_id: holder.user_id,
        type: 'warning',
        title: subject,
        message: text,
        action_url: '/program-holder/students',
        action_label: 'View Students',
        metadata: {
          kind: 'holder_weekly_digest',
          digest_key: periodKey,
          holder_id: holder.id,
          students: digest.students.map((student) => ({
            enrollment_id: student.enrollmentId,
            week: student.week,
            due: student.dueCount,
            completed: student.completedCount,
            incomplete: student.incompleteCount,
          })),
          total_incomplete: digest.totalIncomplete,
        },
        read: false,
      });
      if (insertError) throw new Error('Holder weekly digest: in-app notification failed.');
      result.inAppQueued += 1;
      queuedThisHolder = true;
    }
  }

  // Email copy via the notification_outbox queue (drained by
  // processNotificationQueue). Recipient: the holder's contact email,
  // falling back to their profile email — the same precedence
  // portal-completion-reminders uses for holder/partner contacts.
  let email: string | null = holder.contact_email || null;
  if (!email && holder.user_id) {
    const { data: profile } = await db
      .from('profiles')
      .select('email')
      .eq('id', holder.user_id)
      .maybeSingle();
    email = profile?.email || null;
  }

  let emailAllowed = true;
  if (holder.user_id) {
    const { data: preferences } = await db
      .from('notification_preferences')
      .select('email_course_updates')
      .eq('user_id', holder.user_id)
      .maybeSingle();
    if (preferences && preferences.email_course_updates === false) emailAllowed = false;
  }

  if (email && emailAllowed) {
    const notificationKey =
      'holder-weekly-digest:' +
      createHash('sha256').update(JSON.stringify([periodKey, 'email', email.trim().toLowerCase()])).digest('hex');
    const { data: inserted, error: insertError } = await db
      .from('notification_outbox')
      .upsert(
        {
          channel: 'email',
          to_email: email,
          template_key: 'holder_weekly_digest',
          template_data: {
            name: holderName,
            subject,
            digest_text: text,
            digest_html: html,
            students_url: STUDENTS_URL,
          },
          notification_key: notificationKey,
          status: 'queued',
          scheduled_for: new Date().toISOString(),
          entity_type: 'holder-weekly-digest',
          entity_id: holder.id,
        },
        { onConflict: 'notification_key', ignoreDuplicates: true },
      )
      .select('id');
    if (insertError) throw new Error('Holder weekly digest: email enqueue failed.');
    if (inserted?.length) {
      result.emailsQueued += 1;
      queuedThisHolder = true;
    } else {
      result.duplicatesSkipped += 1;
    }
  } else if (email && !emailAllowed) {
    result.emailSuppressedByPreference += 1;
  }

  if (queuedThisHolder) result.digestsQueued += 1;
}
