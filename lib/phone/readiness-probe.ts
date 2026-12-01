import 'server-only';

import { fetchTwilioWithAuthFallback, twilioAccountSid, twilioAuthorization } from './twilio';
import { derivePhoneDevicePresence } from './availability';
import { ADMIN_FORWARDING_NUMBER } from './forwarding-policy';
import { usesGooglePhoneBindings } from './runtime-authority';
import {
  READINESS_FRESH_MS,
  evaluatePhoneReadiness,
  readinessCheck,
  type PhoneReadiness,
  type PhoneReadinessCheck,
} from './readiness';

/**
 * Server-side phone readiness probes — issue #2166.
 *
 * Every check is a live observation, never a DB row read as proof:
 * Twilio is probed over HTTPS with the account credential; Asterisk is
 * probed through configuration plus PBX-verified registration evidence
 * (heartbeat calls asteriskDeviceStatus before writing last_seen_at, so a
 * `connected` device with a fresh registration_verified_at is PBX
 * evidence, not a self-reported ping). Nothing here places a call, sends
 * a message, or writes to the database. All failures become `fail` /
 * `not_configured` checks — this function never throws, so the admin page
 * can always fall back to "unverified" instead of erroring.
 *
 * The caller must run hydrateProcessEnv() first (Twilio/PBX secrets live
 * in Google Secret Manager in production). No secret, token, or caller
 * PII is ever included in a check detail.
 */

const PROBE_TIMEOUT_MS = 10_000;

type ProbeDeps = {
  fetchFn?: typeof fetch;
  env?: Record<string, string | undefined>;
  now?: Date;
};

async function probeTwilio(
  db: any,
  deps: ProbeDeps,
): Promise<PhoneReadinessCheck[]> {
  const now = deps.now ?? new Date();
  const observedAt = now.toISOString();
  let accountSid: string;
  try {
    accountSid = twilioAccountSid();
    // Validates that at least one credential form is configured; the probe
    // request itself is sent by fetchTwilioWithAuthFallback.
    twilioAuthorization();
  } catch {
    return [
      readinessCheck(
        'twilio_account',
        'not_configured',
        'Twilio account credentials are not configured.',
        observedAt,
      ),
      readinessCheck(
        'twilio_number',
        'not_configured',
        'No Twilio number can be verified without account credentials.',
        observedAt,
      ),
    ];
  }
  let accountOk = false;
  let accountDetail = 'Twilio did not confirm the account.';
  try {
    // A 401 on the API-key pair retries once with the account auth token
    // (see fetchTwilioWithAuthFallback): a stale shadow key must not read
    // as a dead carrier when the token credential is valid.
    const { response, usedAuthFallback } = await fetchTwilioWithAuthFallback(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}.json`,
      {
        redirect: 'error',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      },
      deps.fetchFn ?? fetch,
    );
    if (response.status === 200) {
      accountOk = true;
      accountDetail = usedAuthFallback
        ? 'Twilio account authentication succeeded with the auth token after the API key was rejected.'
        : 'Twilio account authentication succeeded.';
    } else if (response.status === 401) {
      accountDetail = 'Twilio rejected the account credentials (401).';
    } else {
      accountDetail = `Twilio account check returned HTTP ${response.status}.`;
    }
  } catch (cause) {
    accountDetail =
      cause instanceof Error && cause.name === 'TimeoutError'
        ? 'Twilio account check timed out.'
        : 'Twilio account could not be reached.';
  }
  const accountCheck = readinessCheck(
    'twilio_account',
    accountOk ? 'pass' : 'fail',
    accountDetail,
    observedAt,
  );
  if (!accountOk) {
    return [
      accountCheck,
      readinessCheck(
        'twilio_number',
        'unknown',
        'Primary number was not checked because the account check failed.',
        observedAt,
      ),
    ];
  }
  // Voice capability matters: an SMS-only number is not a voice carrier.
  const { data: number, error } = await db
    .from('phone_numbers')
    .select('e164,capabilities')
    .eq('provider', 'twilio')
    .eq('source', 'provider')
    .eq('is_primary', true)
    .eq('status', 'active')
    .maybeSingle();
  if (error || !number) {
    return [
      accountCheck,
      readinessCheck(
        'twilio_number',
        'not_configured',
        'No active primary Twilio provider number is configured.',
        observedAt,
      ),
    ];
  }
  const voiceEnabled = number.capabilities?.voice === true;
  return [
    accountCheck,
    readinessCheck(
      'twilio_number',
      voiceEnabled ? 'pass' : 'fail',
      voiceEnabled
        ? 'Active primary Twilio number has voice capability.'
        : 'Active primary Twilio number does not have voice capability enabled.',
      observedAt,
    ),
  ];
}

function probePbxConfig(deps: ProbeDeps): PhoneReadinessCheck {
  const now = deps.now ?? new Date();
  const observedAt = now.toISOString();
  const env = deps.env ?? process.env;
  const controlUrl = (env.PBX_CONTROL_URL || 'https://phone.elevateforhumanity.org').trim();
  const token = env.PBX_PROVISIONING_TOKEN || '';
  let url: URL;
  try {
    url = new URL(controlUrl);
  } catch {
    return readinessCheck(
      'pbx_config',
      'not_configured',
      'PBX control URL is not configured.',
      observedAt,
    );
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    return readinessCheck(
      'pbx_config',
      'not_configured',
      'PBX control URL must be an https URL without embedded credentials.',
      observedAt,
    );
  }
  if (token.length < 32) {
    return readinessCheck(
      'pbx_config',
      'not_configured',
      'PBX provisioning token is missing or too short.',
      observedAt,
    );
  }
  if (env.NODE_ENV === 'production' && !usesGooglePhoneBindings(env)) {
    return readinessCheck(
      'pbx_config',
      'not_configured',
      'Phone service requires Google Secret Manager runtime bindings in production.',
      observedAt,
    );
  }
  return readinessCheck(
    'pbx_config',
    'pass',
    'PBX control-plane configuration is present.',
    observedAt,
  );
}

async function probePbxRegistrations(
  db: any,
  deps: ProbeDeps,
): Promise<PhoneReadinessCheck> {
  const now = deps.now ?? new Date();
  const observedAt = now.toISOString();
  const { data, error } = await db
    .from('phone_webrtc_devices')
    .select('registration_state, connection_state, last_seen_at, registration_verified_at')
    .eq('provider', 'asterisk')
    .eq('status', 'active')
    .eq('connection_state', 'connected')
    .limit(500);
  if (error) {
    return readinessCheck(
      'pbx_registrations',
      'unknown',
      'PBX registration evidence could not be read.',
      observedAt,
    );
  }
  // Stored state alone is not evidence: a handset that vanished without
  // disconnecting leaves a 'registered' row behind. A device counts only
  // while both its last-seen and its PBX registration verification are
  // inside the freshness window.
  const live = (data ?? []).filter((device: any) => {
    if (!derivePhoneDevicePresence(device, now).live) return false;
    const verifiedAge =
      now.getTime() - Date.parse(device.registration_verified_at ?? '');
    return (
      Number.isFinite(verifiedAge) &&
      verifiedAge >= -5_000 &&
      verifiedAge <= READINESS_FRESH_MS
    );
  }).length;
  return readinessCheck(
    'pbx_registrations',
    live > 0 ? 'pass' : 'fail',
    live > 0
      ? `${live} Asterisk device(s) with PBX-verified SIP registration in the last 120 seconds.`
      : 'No Asterisk device has a PBX-verified SIP registration in the last 120 seconds. Connect a PWA phone from the dial pad.',
    observedAt,
  );
}

/**
 * Administrator cell forwarding, from evidence only. The saved flag on
 * the administrator's extension row is configuration, not activation:
 * activation is proven by the receipt the PBX configuration run writes
 * to phone_systems after it renders the operator route from these same
 * settings and reads the live dialplan back. The receipt must name the
 * currently configured administrator extension, show the cellular leg
 * present, and post-date the last change to the saved setting —
 * otherwise the PBX state may predate the setting and the status stays
 * `unknown`, never `pass`.
 */
async function probeForwarding(
  db: any,
  deps: ProbeDeps,
): Promise<PhoneReadinessCheck> {
  const now = deps.now ?? new Date();
  const observedAt = now.toISOString();
  const { data: system, error: systemError } = await db
    .from('phone_systems')
    .select(
      'id, tenant_id, admin_extension, forwarding_activation_admin_extension, forwarding_activation_cellular, forwarding_activation_verified_at, forwarding_activation_settings_changed_at',
    )
    .eq('status', 'active')
    // Forwarding status describes the platform system only. Without this
    // filter an older tenant-scoped system shadows the platform row and
    // the check reports "not configured" for the whole platform.
    .is('tenant_id', null)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (systemError || !system) {
    return readinessCheck(
      'forwarding',
      'unknown',
      'Forwarding status could not be read.',
      observedAt,
    );
  }
  const admin = system.admin_extension;
  if (system.tenant_id !== null || !admin) {
    return readinessCheck(
      'forwarding',
      'not_configured',
      'No administrator extension is configured on the phone system.',
      observedAt,
    );
  }
  const { data: row, error: rowError } = await db
    .from('communication_extensions')
    .select(
      'enabled, admin_external_fallback, external_fallback_number, forwarding_settings_changed_at, communication_workspaces!inner(phone_system_id)',
    )
    .eq('extension', admin)
    .eq('communication_workspaces.phone_system_id', system.id)
    .maybeSingle();
  if (rowError || !row || row.enabled !== true) {
    return readinessCheck(
      'forwarding',
      'not_configured',
      `Administrator extension ${admin} is not set up.`,
      observedAt,
    );
  }
  // A receipt verifies ONLY the settings revision it was recorded for.
  // forwarding_settings_changed_at moves exclusively when the forwarding
  // fields themselves change (database trigger), so presence heartbeats
  // and other extension writes can neither invalidate a good receipt nor
  // let a stale or late receipt certify settings it never read back.
  const settingsRevision = Date.parse(row.forwarding_settings_changed_at ?? '');
  const receiptRevision = Date.parse(
    system.forwarding_activation_settings_changed_at ?? '',
  );
  const receiptAt = Date.parse(system.forwarding_activation_verified_at ?? '');
  const receiptIsCurrent =
    Number.isFinite(settingsRevision) &&
    Number.isFinite(receiptRevision) &&
    receiptRevision === settingsRevision &&
    system.forwarding_activation_admin_extension === admin &&
    Number.isFinite(receiptAt) &&
    receiptAt >= settingsRevision;
  const receiptCellular = system.forwarding_activation_cellular === true;
  const receiptNoCellular = system.forwarding_activation_cellular === false;
  if (row.admin_external_fallback !== true) {
    if (receiptIsCurrent && receiptNoCellular) {
      return readinessCheck(
        'forwarding',
        'not_configured',
        `Cell forwarding is off for the administrator extension (${admin}), and the live PBX route readback verified the removal at ${system.forwarding_activation_verified_at}.`,
        observedAt,
      );
    }
    if (receiptCellular) {
      // A verified route WITH the cellular leg exists and no readback has
      // verified its removal: reporting a plain "off" would claim the PBX
      // change is complete when it has not been verified.
      return readinessCheck(
        'forwarding',
        'unknown',
        `Cell forwarding is off in settings for the administrator extension (${admin}), but the live PBX route has not yet been verified without the cellular leg. The phone configuration run removes it and records the verification.`,
        observedAt,
      );
    }
    return readinessCheck(
      'forwarding',
      'not_configured',
      `Cell forwarding is off for the administrator extension (${admin}).`,
      observedAt,
    );
  }
  if (row.external_fallback_number !== ADMIN_FORWARDING_NUMBER) {
    return readinessCheck(
      'forwarding',
      'fail',
      'Forwarding is switched on but the destination is not the approved administrator number.',
      observedAt,
    );
  }
  if (receiptIsCurrent && receiptCellular) {
    return readinessCheck(
      'forwarding',
      'pass',
      `Forwarding to the approved administrator number was verified in the live PBX route readback at ${system.forwarding_activation_verified_at}.`,
      observedAt,
    );
  }
  if (receiptIsCurrent && receiptNoCellular) {
    return readinessCheck(
      'forwarding',
      'unknown',
      `Forwarding is saved on for the administrator extension (${admin}), but the live PBX route readback for the current settings shows no cellular leg, so calls are not reaching the administrator cell phone. The phone configuration run records a new verification when the route carries the leg.`,
      observedAt,
    );
  }
  return readinessCheck(
    'forwarding',
    'unknown',
    'Forwarding is saved in settings, but PBX activation has not been verified for the current settings. The phone configuration run applies it and records the verification.',
    observedAt,
  );
}

async function probeCallHistory(db: any, deps: ProbeDeps): Promise<PhoneReadinessCheck> {
  const now = deps.now ?? new Date();
  const observedAt = now.toISOString();
  const { count, error } = await db
    .from('phone_calls')
    .select('id', { count: 'exact', head: true });
  if (error) {
    return readinessCheck(
      'call_history',
      'unknown',
      'Call history could not be read.',
      observedAt,
    );
  }
  return readinessCheck(
    'call_history',
    (count ?? 0) > 0 ? 'pass' : 'unknown',
    (count ?? 0) > 0
      ? `${count} call(s) recorded.`
      : 'No calls recorded yet.',
    observedAt,
  );
}

/**
 * Run every probe. Never throws: an unexpected failure is reported as an
 * `unknown` check so callers can always render "unverified".
 */
export async function probePhoneReadiness(
  db: any,
  deps: ProbeDeps = {},
): Promise<PhoneReadiness> {
  const now = deps.now ?? new Date();
  const observedAt = now.toISOString();
  const settled = await Promise.allSettled([
    probeTwilio(db, deps),
    Promise.resolve(probePbxConfig(deps)),
    probePbxRegistrations(db, deps),
    probeCallHistory(db, deps),
    probeForwarding(db, deps),
  ]);
  const checks: PhoneReadinessCheck[] = [];
  for (const result of settled) {
    if (result.status === 'fulfilled') {
      checks.push(...(Array.isArray(result.value) ? result.value : [result.value]));
    }
  }
  // These two are never inferred from code. They stay `unknown` until a
  // human provisions the service / records a real call (see README.md).
  checks.push(
    readinessCheck(
      'call_test',
      'unknown',
      'No real-call audio acceptance test has been recorded. A test call is required before the phone is treated as call-ready.',
      observedAt,
    ),
    readinessCheck(
      'webrtc_meetings',
      'unknown',
      'Live meeting-service connectivity and audio/video have not been verified by this phone check. Workspace activation and saved credentials do not establish meeting acceptance.',
      observedAt,
    ),
    readinessCheck(
      'voice_webhook',
      'info',
      'Inbound voice arrives by SIP trunk to the PBX by design; no Twilio voice webhook exists or is expected, so this route is not observable here.',
      observedAt,
    ),
  );
  return evaluatePhoneReadiness(checks, now);
}
