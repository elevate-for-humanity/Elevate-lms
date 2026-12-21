import 'server-only';
import { logger } from '@/lib/logger';

/**
 * ELLIE = curriculum. Her "check" jobs, previously cron-called routes
 * that 404'd every run (/api/internal/at-risk-detection, dropout-score,
 * lesson-pace-check). Real queries over at_risk_learners /
 * program_enrollments / lesson_progress; findings land as durable,
 * idempotent notifications (the consumer-visible record), never as a
 * swallowed warning. A missing view/table throws so the cron fails
 * loudly instead of pretending to check.
 */

type Db = { from: (table: string) => any };

export function dropoutScore(daysInactive: number, completedLast14d: number): number {
  const inactivity = Math.min(70, Math.max(0, daysInactive) * 3);
  const pace = completedLast14d === 0 ? 30 : completedLast14d < 3 ? 15 : 0;
  return Math.min(100, inactivity + pace);
}

export function lessonPaceFlag(input: {
  enrolledDays: number;
  completedLast14d: number;
}): 'on_pace' | 'slow' | 'stalled' {
  if (input.enrolledDays < 14) return 'on_pace';
  if (input.completedLast14d === 0) return 'stalled';
  if (input.completedLast14d < 3) return 'slow';
  return 'on_pace';
}

async function notify(db: Db, row: Record<string, unknown>): Promise<boolean> {
  const { error } = await db
    .from('notifications')
    .upsert(row, { onConflict: 'idempotency_key', ignoreDuplicates: true });
  if (error) {
    logger.error('[ELLIE check] notification write failed', error);
    return false;
  }
  return true;
}

async function atRiskRows(db: Db, limit: number) {
  const { data, error } = await db
    .from('at_risk_learners')
    .select('user_id, enrollment_id, full_name, program_slug, days_inactive')
    .order('days_inactive', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`ELLIE_AT_RISK_QUERY_FAILED: ${error.message}`);
  return (data ?? []) as Array<Record<string, any>>;
}

export async function runAtRiskDetection(db: Db, now = new Date()) {
  const rows = await atRiskRows(db, 200);
  const day = now.toISOString().slice(0, 10);
  let notified = 0;
  for (const row of rows) {
    if (!row.user_id || !row.enrollment_id) continue;
    const ok = await notify(db, {
      user_id: row.user_id,
      type: 'ellie_at_risk',
      title: 'ELLIE check: learner at risk',
      message: `${row.full_name ?? 'Learner'} has been inactive ${row.days_inactive ?? '?'} days in ${row.program_slug ?? 'their program'}. Reach out and restart the next lesson.`,
      metadata: { agent: 'ELLIE', role: 'CURRICULUM', enrollment_id: row.enrollment_id, days_inactive: row.days_inactive },
      idempotency_key: `ellie-at-risk:${row.enrollment_id}:${day}`,
    });
    if (ok) notified += 1;
  }
  return { agent: 'ELLIE', check: 'at-risk-detection', scanned: rows.length, notified };
}

export async function runDropoutScore(db: Db, now = new Date()) {
  const rows = await atRiskRows(db, 200);
  const since = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const week = `${now.getUTCFullYear()}-W${Math.ceil(((now.getTime() - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7)}`;
  let high = 0;
  let notified = 0;
  for (const row of rows) {
    if (!row.user_id || !row.enrollment_id) continue;
    const { count, error } = await db
      .from('lesson_progress')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', row.user_id)
      .eq('completed', true)
      .gte('updated_at', since);
    if (error) throw new Error(`ELLIE_DROPOUT_QUERY_FAILED: ${error.message}`);
    const score = dropoutScore(Number(row.days_inactive ?? 0), count ?? 0);
    if (score < 60) continue;
    high += 1;
    const ok = await notify(db, {
      user_id: row.user_id,
      type: 'ellie_dropout_risk',
      title: 'ELLIE check: high dropout risk',
      message: `${row.full_name ?? 'Learner'} dropout-risk score ${score}/100 (${row.days_inactive ?? '?'} days inactive, ${count ?? 0} lessons completed in 14 days).`,
      metadata: { agent: 'ELLIE', role: 'CURRICULUM', enrollment_id: row.enrollment_id, score },
      idempotency_key: `ellie-dropout:${row.enrollment_id}:${week}`,
    });
    if (ok) notified += 1;
  }
  return { agent: 'ELLIE', check: 'dropout-score', scanned: rows.length, highRisk: high, notified };
}

export async function runLessonPaceCheck(db: Db, now = new Date()) {
  const { data: enrollments, error } = await db
    .from('program_enrollments')
    .select('id, student_id, created_at')
    .eq('status', 'active')
    .order('created_at', { ascending: true })
    .limit(200);
  if (error) throw new Error(`ELLIE_PACE_QUERY_FAILED: ${error.message}`);
  const since = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const week = `${now.getUTCFullYear()}-W${Math.ceil(((now.getTime() - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7)}`;
  let stalled = 0;
  let slow = 0;
  let notified = 0;
  for (const enrollment of (enrollments ?? []) as Array<Record<string, any>>) {
    if (!enrollment.student_id) continue;
    const enrolledDays = enrollment.created_at
      ? Math.floor((now.getTime() - Date.parse(enrollment.created_at)) / 86400000)
      : 0;
    if (enrolledDays < 14) continue;
    const { count, error: progressError } = await db
      .from('lesson_progress')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', enrollment.student_id)
      .eq('completed', true)
      .gte('updated_at', since);
    if (progressError) throw new Error(`ELLIE_PACE_QUERY_FAILED: ${progressError.message}`);
    const flag = lessonPaceFlag({ enrolledDays, completedLast14d: count ?? 0 });
    if (flag === 'on_pace') continue;
    if (flag === 'stalled') stalled += 1;
    else slow += 1;
    const ok = await notify(db, {
      user_id: enrollment.student_id,
      type: 'ellie_lesson_pace',
      title: flag === 'stalled' ? 'ELLIE check: lessons stalled' : 'ELLIE check: lesson pace slow',
      message: `No lesson momentum in the last 14 days (${count ?? 0} completed). Open your next lesson to restart your pace.`,
      metadata: { agent: 'ELLIE', role: 'CURRICULUM', enrollment_id: enrollment.id, flag, completedLast14d: count ?? 0 },
      idempotency_key: `ellie-pace:${enrollment.id}:${week}`,
    });
    if (ok) notified += 1;
  }
  return { agent: 'ELLIE', check: 'lesson-pace-check', scanned: enrollments?.length ?? 0, stalled, slow, notified };
}
