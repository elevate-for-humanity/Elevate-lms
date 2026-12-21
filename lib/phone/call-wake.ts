import 'server-only';
import type { PushNotification } from '@/lib/notifications/push-service';

/**
 * Call-wake push (PWA ring fix, cause 1 of the 2026-11-25 ring audit): when an
 * inbound call is routed to a PWA extension whose app is not currently
 * registered, the owner's phone gets a Web Push immediately, so it buzzes and
 * shows a persistent incoming-call notification. Tapping the notification
 * opens the phone page in wake mode (`?wake=1`), which connects/registers at
 * once and surfaces the incoming-call UI.
 *
 * Trigger contract: the PBX side POSTs to /api/internal/phone/call-alert the
 * moment a call is routed to an extension (same bearer-token contract as the
 * voicemail ingestion route). This module is the targeting core: given the
 * resolved extension row it decides whether a wake is warranted and builds
 * the notification. A wake is sent for every routed call, even when another
 * device for the extension is live: a desktop tab that stays registered must
 * not stop a backgrounded phone (e.g. an Android PWA) from ringing. The PBX
 * adds a late-joining leg so a device that registers after the wake still
 * joins the ringing call, and the service worker suppresses the notification
 * on a device whose phone window is already focused (no double alert there).
 *
 * Ring modes that silence the phone (offline / do_not_disturb / silent) also
 * silence the wake: the holder chose not to be rung. 'ring' and 'vibrate'
 * wake. The holder's push preference (notification_preferences.push_enabled)
 * is honored the same way as for missed-call alerts.
 *
 * The send is best-effort by design: every failure path resolves to a result
 * object, never a throw, so a wake problem can never affect call handling.
 * The sender is injected so this module stays free of provider imports and
 * unit-testable; the route wires in PushNotificationService.
 */

export const CALL_WAKE_TYPE = 'incoming_call';
/** Mirrors the live-device window in apps/lms/app/api/program-holder/phone/route.ts. */
export const CALL_WAKE_LIVE_WINDOW_MS = 120_000;
export const CALL_WAKE_VIBRATE = [400, 200, 400, 200, 400, 200, 400];

export type CallWakeInput = {
  callId: string;
  extension: string;
  /** Validated caller identifier: 'unknown', a short extension, or E.164-ish. */
  caller: string;
  callerName?: string | null;
};

export type CallWakeExtension = {
  id: string;
  profile_id?: string | null;
  ring_mode?: string | null;
};

export type CallWakeReason =
  | 'sent'
  | 'no_recipient'
  | 'ring_mode_muted'
  | 'push_disabled'
  | 'no_subscriptions';

export type CallWakeResult = {
  sent: boolean;
  reason: CallWakeReason;
  acceptedDeviceCount?: number;
};

export type CallWakePlan =
  | { send: true }
  | { send: false; reason: Exclude<CallWakeReason, 'sent'> };

function isCallWakeSkip(
  plan: CallWakePlan,
): plan is { send: false; reason: Exclude<CallWakeReason, 'sent'> } {
  return !plan.send;
}

const MUTED_RING_MODES = new Set(['offline', 'do_not_disturb', 'silent']);

/** Pure targeting decision, in priority order. */
export function planCallWake(input: {
  profileId?: string | null;
  ringMode?: string | null;
  pushEnabled?: boolean | null;
}): CallWakePlan {
  if (!input.profileId) return { send: false, reason: 'no_recipient' };
  if (MUTED_RING_MODES.has(String(input.ringMode || ''))) {
    return { send: false, reason: 'ring_mode_muted' };
  }
  if (input.pushEnabled === false) return { send: false, reason: 'push_disabled' };
  return { send: true };
}

/** Count devices that would ring on their own right now (presence derivation, diagnostics only). */
export async function countLiveDevices(
  db: any,
  extensionId: string,
  now: Date = new Date(),
): Promise<number> {
  const { count, error } = await db
    .from('phone_webrtc_devices')
    .select('id', { count: 'exact', head: true })
    .eq('extension_id', extensionId)
    .eq('status', 'active')
    .eq('provider', 'asterisk')
    .eq('connection_state', 'connected')
    .gte('last_seen_at', new Date(now.getTime() - CALL_WAKE_LIVE_WINDOW_MS).toISOString());
  if (error) throw new Error('call_wake_presence_unavailable');
  return count ?? 0;
}

export function callWakeCallerLabel(input: CallWakeInput): string {
  const name = String(input.callerName || '').replace(/\s+/g, ' ').trim();
  if (name) return name.slice(0, 80);
  const caller = String(input.caller || '').trim();
  if (!caller || caller === 'unknown') return 'Unknown caller';
  return caller;
}

/** Absolute wake URL on the dedicated phone origin, so the tap lands in
 * Elevate Phone no matter which origin's worker received the push (P3). */
export function buildCallWakeUrl(input: CallWakeInput): string {
  const params = new URLSearchParams({
    wake: '1',
    call: input.callId,
    from: String(input.caller || 'unknown'),
  });
  return `https://phone.elevateforhumanity.org/phone/dial-pad?${params.toString()}`;
}

export function buildCallWakeNotification(input: CallWakeInput): PushNotification {
  const label = callWakeCallerLabel(input);
  return {
    title: `Incoming call — ${label}`,
    body: `Extension ${input.extension} is ringing now. Tap to open your phone and answer.`,
    icon: '/icon-phone-192.png',
    badge: '/icon-phone-192.png',
    url: buildCallWakeUrl(input),
    tag: `incoming-call-${input.callId}`,
    requireInteraction: true,
    vibrate: [...CALL_WAKE_VIBRATE],
    data: {
      type: CALL_WAKE_TYPE,
      callId: input.callId,
      extension: input.extension,
      caller: String(input.caller || 'unknown'),
    },
  };
}

/**
 * Orchestrates one wake: preference check → plan → send.
 * `sendPush` is PushNotificationService.sendToUserWithDatabase in production.
 * Never throws for send-side failures.
 */
export async function sendCallWakePush(
  db: any,
  extension: CallWakeExtension,
  input: CallWakeInput,
  sendPush: (profileId: string, notification: PushNotification) => Promise<number>,
): Promise<CallWakeResult> {
  const profileId = extension.profile_id || null;
  if (!profileId) return { sent: false, reason: 'no_recipient' };
  if (MUTED_RING_MODES.has(String(extension.ring_mode || ''))) {
    return { sent: false, reason: 'ring_mode_muted' };
  }
  const { data: preferences } = await db
    .from('notification_preferences')
    .select('push_enabled')
    .eq('user_id', profileId)
    .maybeSingle();
  const plan = planCallWake({
    profileId,
    ringMode: extension.ring_mode,
    pushEnabled: preferences?.push_enabled,
  });
  if (isCallWakeSkip(plan)) return { sent: false, reason: plan.reason };
  let acceptedDeviceCount = 0;
  try {
    acceptedDeviceCount = await sendPush(profileId, buildCallWakeNotification(input));
  } catch {
    acceptedDeviceCount = 0;
  }
  if (acceptedDeviceCount <= 0) return { sent: false, reason: 'no_subscriptions' };
  return { sent: true, reason: 'sent', acceptedDeviceCount };
}
