import 'server-only';
import webpush from 'web-push';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getSecrets } from '@/lib/secrets';
import { alertPresentation, isPushEndpoint, emailAlertUrl } from './pwa-alert-settings';
import { appsForAlertKind } from './push-scope';
export async function processPwaAlerts() {
  const db = await requireAdminClient();
  const { error: emitError } = await db.rpc('emit_recorded_student_alerts');
  if (emitError) throw Error('Student alert generation unavailable');
  const config = await getSecrets(['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY']);
  const publicKey = config.VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY,
    privateKey = config.VAPID_PRIVATE_KEY || process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return { configured: false, accepted: 0, review: 0 };
  const { data: rows, error } = await db.rpc('claim_pwa_alert_deliveries', { batch_size: 20 });
  if (error) throw Error('PWA delivery claim unavailable');
  let accepted = 0,
    review = 0;
  await Promise.all(
    (rows || []).map(async (row: any) => {
      let state = 'skipped',
        acceptedDevices = 0,
        resolution: string | null =
          'No eligible app-scoped device was available when this alert was claimed.';
      try {
        const { data: notification, error: noticeError } = await db
          .from('notifications')
          .select('title,message,metadata,action_url')
          .eq('id', row.notification_id)
          .eq('user_id', row.user_id)
          .maybeSingle();
        if (noticeError || !notification) throw Error('Notification details unavailable');
        const presentation = alertPresentation(notification, row.kind);
        // Call/voicemail alerts must survive the lock screen and ring loudly.
        const important = ['call', 'missed_call', 'voicemail'].includes(
          String(notification.metadata?.alert_kind ?? row.kind ?? ''),
        );
        const { data: preferences } = await db
          .from('pwa_alert_preferences')
          .select('sound,volume,profile:profiles!user_id(role)')
          .eq('user_id', row.user_id)
          .maybeSingle();
        const profile = Array.isArray(preferences?.profile)
          ? preferences.profile[0]
          : preferences?.profile;
        // App-scoped: call/voicemail alerts ring only the phone app, email
        // only Mail/Admin/LMS, student alerts only Admin/LMS (P3/M1).
        const alertKind = String(notification.metadata?.alert_kind ?? row.kind ?? '');
        const { data: devices, error: deviceError } = await db
          .from('push_subscriptions')
          .select('endpoint,p256dh,auth')
          .eq('user_id', row.user_id)
          .eq('active', true)
          .in('app', appsForAlertKind(row.kind === 'email' ? 'email' : alertKind))
          .limit(5);
        if (deviceError) throw Error('Device list unavailable');
        if (devices?.length) {
          const results = await Promise.allSettled(
            devices
              .filter((device: any) => isPushEndpoint(device.endpoint))
              .map(async (device: any) => {
                await webpush.sendNotification(
                  { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
                  JSON.stringify({
                    title: presentation.title,
                    silent: preferences?.sound === 'silent' || Number(preferences?.volume) === 0,
                    body: presentation.body,
                    important,
                    requireInteraction: important,
                    ...(important ? { vibrate: [400, 200, 400, 200, 400] } : {}),
                    url:
                      row.kind === 'email'
                        ? emailAlertUrl(notification, ['admin', 'super_admin'].includes(profile?.role))
                        : row.kind === 'inactive'
                          ? 'https://admin.elevateforhumanity.org/at-risk'
                          : 'https://admin.elevateforhumanity.org/students',
                    tag: 'pwa-alert-' + row.notification_id,
                  }),
                  {
                    TTL: 300,
                    timeout: 5000,
                    vapidDetails: {
                      subject: 'mailto:admin@elevateforhumanity.org',
                      publicKey,
                      privateKey,
                    },
                  },
                );
              }),
          );
          acceptedDevices = results.filter((r) => r.status === 'fulfilled').length;
          state = !results.length
            ? 'skipped'
            : results.some((r) => r.status === 'rejected')
              ? 'review_required'
              : 'accepted';
          resolution =
            state === 'accepted'
              ? `Push provider accepted delivery on ${acceptedDevices} device(s).`
              : state === 'review_required'
                ? 'Push provider rejected the send or its outcome is uncertain — held for review, not resent.'
                : 'Every eligible device endpoint was filtered out as not a push endpoint.';
        } else {
          // No app-scoped device: distinguish "no device at all" from the
          // legacy case — subscriptions registered before app scoping
          // (app='unknown') can never match a scoped send and the device
          // must re-register. Either way the reason is recorded, never
          // a silent skip.
          const { count: anyActive } = await db
            .from('push_subscriptions')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', row.user_id)
            .eq('active', true);
          resolution = anyActive
            ? 'Recipient has active device(s) but none registered for this alert’s apps (legacy unscoped or other-app registration) — device must re-register.'
            : 'Recipient has no active push device registered.';
        }
      } catch {
        state = 'review_required';
        resolution =
          'Push delivery failed or its outcome is uncertain — held for review, not resent.';
      }
      const { error: saveError } = await db
        .from('pwa_alert_deliveries')
        .update({
          status: state,
          accepted_devices: acceptedDevices,
          resolution,
          finished_at: new Date().toISOString(),
        })
        .eq('notification_id', row.notification_id)
        .eq('status', 'processing');
      if (saveError || state === 'review_required') review++;
      else if (state === 'accepted') accepted++;
    }),
  );
  return { configured: true, accepted, review };
}
