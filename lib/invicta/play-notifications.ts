import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PushNotificationService } from '@/lib/notifications/push-service';
import { INVICTA_CUSTOMER_RUN_FILTER } from './customer-run-scope';
import { playActionsEnabled } from './play-distribution';
import {
  PLAY_NOTIFIED_EVENT,
  buildInvictaJobFinishedNotification,
  isInvictaTerminalStatus,
} from './play-review';

/**
 * Job-finished push for the Play surface (post-approval; flag-gated).
 *
 * Delivery design, stated plainly: the notifier is called from the
 * studio step drain right after a customer lane runs (the drain is the
 * one place every customer job passes through on its way to a terminal
 * state), and it is INLINE BUT BOUNDED — the send is raced against an
 * 8-second ceiling (the push provider's own per-subscription timeout is
 * 10s), every failure is swallowed, and the attempt is written to the
 * run's event ledger so a run is never notified twice. It is NOT an
 * outbox: a send that fails inside the bound is recorded with its sent
 * count and not retried by this path. Moving to the notification outbox
 * pattern is the recorded follow-up if delivery ever needs retries.
 *
 * The subscription seam: subscriptions registered from the Play surface
 * are stamped app='marketing' server-side (the Play surface lives on the
 * marketing origin inside the marketing service worker's scope), so the
 * send is scoped to ['marketing'] through the existing push service.
 * Actually reaching an Android device additionally needs the TWA to be
 * rebuilt with enableNotifications=true — a new AAB, listed as the one
 * native step in the approval-day ship checklist. Until then this code
 * delivers to the customer's web-PWA subscriptions and records zero
 * sent when the customer has none.
 */

const SEND_BOUND_MS = 8000;

export type PlayNotifyResult =
  | { sent: number; skipped?: undefined }
  | { sent: 0; skipped: 'flag_off' | 'not_customer_run' | 'not_terminal' | 'already_notified' };

export async function notifyInvictaPlayJobFinished(
  db: SupabaseClient<any>,
  runId: string,
): Promise<PlayNotifyResult> {
  if (!playActionsEnabled()) return { sent: 0, skipped: 'flag_off' };

  const { data: run, error } = await db
    .from('studio_runs')
    .select('id, user_id, goal, status')
    .eq('id', runId)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .maybeSingle();
  if (error || !run) return { sent: 0, skipped: 'not_customer_run' };
  if (!isInvictaTerminalStatus(run.status)) return { sent: 0, skipped: 'not_terminal' };

  const [{ data: submitted }, { data: notified }] = await Promise.all([
    db.from('studio_run_events').select('id').eq('run_id', runId).eq('event_type', 'invicta.job.submitted').limit(1),
    db.from('studio_run_events').select('id').eq('run_id', runId).eq('event_type', PLAY_NOTIFIED_EVENT).limit(1),
  ]);
  if (!submitted?.length) return { sent: 0, skipped: 'not_customer_run' };
  if (notified?.length) return { sent: 0, skipped: 'already_notified' };

  const notification = buildInvictaJobFinishedNotification({
    id: run.id,
    goal: run.goal,
    status: run.status,
  });
  let sent = 0;
  let outcome = 'sent';
  try {
    sent = await Promise.race([
      new PushNotificationService().sendToUserWithDatabase(db, run.user_id, notification, ['marketing']),
      new Promise<number>((resolve) =>
        setTimeout(() => {
          outcome = 'bound_exceeded';
          resolve(0);
        }, SEND_BOUND_MS),
      ),
    ]);
  } catch {
    outcome = 'send_failed';
    sent = 0;
  }
  // The attempt is the receipt: even a zero-send attempt is recorded so
  // the drain never loops on a terminal run, and the ledger says exactly
  // what happened.
  await db
    .from('studio_run_events')
    .insert({
      run_id: runId,
      event_type: PLAY_NOTIFIED_EVENT,
      level: 'info',
      message: 'Job-finished push attempted for the Android app.',
      payload: { sent, outcome, status: run.status, source: 'google-play' },
    })
    .then(undefined, () => undefined);
  return { sent };
}
