import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { chmod, chown, mkdir, readFile, readdir, readlink, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const execFileAsync = promisify(execFile);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENDPOINT = /^pwa-[0-9a-f]{40}$/;
const EXTENSION = /^(0|[1-9][0-9]{2})$/;
const DEVICE = /^[A-Za-z0-9_-]{8,128}$/;
const DEVICE_KIND = new Set(['mobile', 'desktop']);
const SECRET_VERSION = /^projects\/(elegant-racer-299721|484736877039)\/secrets\/[A-Za-z0-9_-]+\/versions\/([0-9]+|latest)$/;
const LEASE_MS = 10 * 60 * 1000;
const CALL_ALERT_URL = 'https://admin.elevateforhumanity.org/api/internal/phone/call-alert';
// Ring window for a routed call whose extension has no registered device:
// the subroutine fires the call-wake hook once, then re-scans for a contact
// every WAKE_WAIT_SECONDS. 6 tries x 2s keeps the caller ringing for ~12s
// (inside the call-alert endpoint's 60s freshness window) before the call
// falls through to the existing unavailable/voicemail path.
// Elevate's public number; the carrier trunk rejects calls presenting an extension.
const OUTBOUND_CALLER_ID = '+14632401404';
// +1 also covers Canada, the Caribbean and premium-rate numbers; only US numbers may reach the carrier.
const NON_US_NANP_AREA_CODES = [
  '204', '226', '236', '249', '250', '257', '263', '289', '306', '343', '354', '365', '367', '368', '382', '387', '403', '416', '418', '428', '431', '437', '438', '450', '460', '468', '474', '506', '514', '519', '548', '579', '581', '584', '587', '600', '604', '613', '622', '639', '647', '672', '683', '705', '709', '742', '753', '778', '780', '782', '807', '819', '825', '867', '873', '879', '902', '905', '942', '242', '246', '264', '268', '284', '345', '441', '473', '649', '658', '664', '721', '758', '767', '784', '809', '829', '849', '868', '869', '876', '900', '976',
];
const WAKE_WAIT_SECONDS = 2;
const WAKE_MAX_TRIES = 6;
const SCAN_CONTEXT = 'elevate-pwa-scan';
const LATE_CONTEXT = 'elevate-pwa-late';
const LATE_SCAN_CONTEXT = 'elevate-pwa-late-scan';
const seenVariable = (endpointId) => `PWA_SEEN_${endpointId.replace(/[^A-Za-z0-9]/g, '_')}`;
// The wake hook embeds the provisioning token in a generated config file
// (0640, alongside the SIP credentials it already holds). Only a token free
// of shell- and dialplan-significant characters may be embedded; anything
// else renders the legacy subroutine instead of an injectable hook line.
const CALL_ALERT_TOKEN = /^[^\s'"\\$`]{32,}$/;
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;

class ProvisioningError extends Error {
  constructor(code, status = 503) { super(code); this.code = code; this.status = status; }
}

// Only fixed vocabulary crosses the journal boundary; never reflect exceptions.
const FAILURE_CODES = new Set('asterisk_command_failed asterisk_endpoint_unverified asterisk_aor_unverified asterisk_dialplan_unverified asterisk_revocation_unverified asterisk_reload_failed asterisk_configuration_rejected asterisk_rollback_failed provisioner_quarantined provisioner_unavailable ownership_unavailable device_authorization_unavailable phone_system_configuration_invalid invalid_stored_record invalid_generation invalid_stored_state duplicate_extension unknown'.split(' '));
export function reportFailure(operation, phase, error, write = line => process.stderr.write(line)) {
  const code = error instanceof ProvisioningError && FAILURE_CODES.has(error.code) ? error.code : 'unknown';
  if (!['provision', 'status', 'revoke', 'expiry', 'reconciliation'].includes(operation) ||
      !['apply', 'rollback', 'request', 'timer'].includes(phase)) return;
  // Diagnostics must never change rollback, quarantine, or response behavior.
  try { write(`PBX failure v1 ${new Date().toISOString()} ${operation} ${phase} ${code}\n`); } catch { /* best effort */ }
}

export function validateIdentity(input) {
  if (!input || !UUID.test(input.profileId || '') || !UUID.test(input.extensionId || '') || !DEVICE.test(input.deviceId || '')) {
    throw new ProvisioningError('invalid_identity', 400);
  }
  // Device kind is advisory classification from the enrolling browser, not
  // an authorization claim: anything outside the fixed vocabulary defaults
  // to 'desktop' (secondary), never to primary.
  const deviceKind = typeof input.deviceKind === 'string' && DEVICE_KIND.has(input.deviceKind) ? input.deviceKind : 'desktop';
  return { profileId: input.profileId.toLowerCase(), extensionId: input.extensionId.toLowerCase(), deviceId: input.deviceId, deviceKind };
}

export function endpointFor(identity) {
  return `pwa-${createHash('sha256').update(`${identity.profileId}:${identity.deviceId}`).digest('hex').slice(0, 40)}`;
}

function validateRecord(record) {
  const identity = validateIdentity(record);
  if (record.endpointId !== endpointFor(identity) || !ENDPOINT.test(record.endpointId) ||
      !EXTENSION.test(record.extension) || !/^[A-Za-z0-9_-]{43}$/.test(record.password) ||
      !Number.isInteger(record.ringSeconds) || record.ringSeconds < 5 || record.ringSeconds > 60 ||
      !Number.isSafeInteger(record.expiresAt) || !EXTENSION.test(record.adminExtension) ||
      !/^[A-Za-z_]+(?:\/[A-Za-z_+-]+)+$/.test(record.timezone) ||
      !['ring', 'vibrate', 'silent', 'do_not_disturb', 'offline'].includes(record.ringMode) ||
      !['manual', 'schedule'].includes(record.availabilitySource)) {
    throw new ProvisioningError('invalid_stored_record');
  }
  // Records written before device priority existed carry no kind; they
  // validate as desktop (secondary) until the device re-provisions with the
  // kind its browser reports now. The normalized copy is returned so
  // callers render the kind the record validates as.
  return { ...record, deviceKind: identity.deviceKind };
}

// An extension policy is the directory-level half of a device record: the
// extension's saved ring policy with no device, endpoint or credential. It
// exists so an enabled extension renders its ring subroutine (wake window,
// ringback, voicemail fallthrough) even before any holder has provisioned a
// device; a device record for the same extension always supersedes it.
function validatePolicy(policy) {
  if (!policy || !UUID.test(policy.profileId || '') || !UUID.test(policy.extensionId || '') ||
      !EXTENSION.test(policy.extension || '') ||
      !Number.isInteger(policy.ringSeconds) || policy.ringSeconds < 5 || policy.ringSeconds > 60 ||
      !EXTENSION.test(policy.adminExtension || '') ||
      !/^[A-Za-z_]+(?:\/[A-Za-z_+-]+)+$/.test(policy.timezone || '') ||
      !['ring', 'vibrate', 'silent', 'do_not_disturb', 'offline'].includes(policy.ringMode) ||
      !['manual', 'schedule'].includes(policy.availabilitySource)) {
    throw new ProvisioningError('invalid_stored_record');
  }
  return policy;
}

export function renderConfiguration(inputRecords, options = {}) {
  const records = inputRecords.map(validateRecord);
  const policies = (Array.isArray(options.extensionPolicies) ? options.extensionPolicies : []).map(validatePolicy);
  const policyByExtension = new Map();
  for (const policy of policies) {
    if (!policyByExtension.has(policy.extension)) policyByExtension.set(policy.extension, policy);
  }
  const callAlertToken = typeof options.callAlertToken === 'string' && CALL_ALERT_TOKEN.test(options.callAlertToken)
    ? options.callAlertToken : null;
  const extensionOwners = new Map();
  for (const record of records) {
    const owner = extensionOwners.get(record.extension);
    if (owner && owner !== record.extensionId) throw new ProvisioningError('duplicate_extension');
    extensionOwners.set(record.extension, record.extensionId);
  }
  for (const policy of policies) {
    const owner = extensionOwners.get(policy.extension);
    if (owner && owner !== policy.extensionId) throw new ProvisioningError('duplicate_extension');
  }
  const pjsip = ['; Generated by Elevate PBX provisioning. Contains credentials; never log or commit.'];
  const dialplan = ['; Generated scoped WebRTC routes. Carrier and PARIS routes remain unchanged.', '[elevate-pwa]',
    'exten => 0,1,Goto(elevate-pwa-dispatch,0,1)', 'exten => _XXX,1,Goto(elevate-pwa-dispatch,${EXTEN},1)',
    'exten => _+1NXXNXXXXXX,1,GotoIf($[${ELEVATE_PWA_LEASE}<=${EPOCH}]?unavailable)',
    ' same => n,GotoIf($[${REGEX("^\\+1(' + NON_US_NANP_AREA_CODES.join('|') + ')" ${EXTEN})}]?unavailable)',
    ` same => n,Set(CALLERID(all)="Elevate for Humanity" <${OUTBOUND_CALLER_ID}>)`, ' same => n,Goto(pstn-out,${EXTEN},1)',
    ' same => n(unavailable),Congestion(3)', ' same => n,Hangup()',
    'exten => _.,1,Congestion(3)', ' same => n,Hangup()', '[elevate-pwa-dispatch]',
    'exten => _X!,1,GotoIf($[${ELEVATE_PWA_LEASE}<=${EPOCH}]?unavailable)',
    ' same => n,GotoIf($[${DIALPLAN_EXISTS(elevate-pwa-extensions,${EXTEN},1)}=0]?unavailable)',
    ' same => n,Gosub(elevate-pwa-extensions,${EXTEN},1)',
    ' same => n,GotoIf($["${DIALSTATUS}"="ANSWER"]?finished)',
    ' same => n(unavailable),Congestion(3)', ' same => n(finished),Hangup()', '[elevate-pwa-extensions]'];
  for (const record of records) {
    const id = record.endpointId;
    pjsip.push(`\n[${id}]`, 'type=endpoint', 'context=elevate-pwa', 'disallow=all', 'allow=ulaw,alaw',
      `auth=${id}-auth`, `aors=${id}`, 'webrtc=yes', 'dtls_auto_generate_cert=yes', 'media_encryption=dtls',
      'dtls_verify=fingerprint', 'dtls_setup=actpass', 'ice_support=yes', 'rtcp_mux=yes', 'use_avpf=yes',
      'media_use_received_transport=yes', 'direct_media=no', 'rewrite_contact=yes', 'force_rport=yes',
      'rtp_symmetric=yes', 'identify_by=username,auth_username', `callerid=Extension ${record.extension} <${record.extension}>`,
      `set_var=ELEVATE_PWA_LEASE=${Math.floor(record.expiresAt / 1000)}`,
      `\n[${id}-auth]`, 'type=auth', 'auth_type=userpass', `username=${id}`, `password=${record.password}`,
      `\n[${id}]`, 'type=aor', 'max_contacts=1', 'remove_existing=yes', 'default_expiration=120',
      'minimum_expiration=60', 'maximum_expiration=300', 'qualify_frequency=30', 'qualify_timeout=3.0');
  }
  const scans = [];
  const lateJoin = [];
  const lateScans = [];
  // Device priority (Fix 1): a mobile device is the primary ring target and
  // a desktop browser is secondary. Contacts are collected into two lists
  // and the dialled list is the primary list whenever any primary device is
  // registered, so a desktop tab left open can never answer before the
  // phone. With no primary device registered, desktop devices ring exactly
  // as before. `lines` is the dialplan section the contacts belong to (the
  // extension subroutine, or a scan subroutine) and `target` is the list
  // the device's contacts are appended to.
  const appendDeviceContacts = (lines, record, target) => {
    lines.push(' same => n,Set(PWA_DEVICE_CONTACTS=)',
      ` same => n,ExecIf($[\${EPOCH}<${Math.floor(record.expiresAt / 1000)}]?Set(PWA_DEVICE_CONTACTS=\${PJSIP_DIAL_CONTACTS(${record.endpointId})}))`,
      ` same => n,ExecIf($[\${LEN(\${PWA_DEVICE_CONTACTS})}>0]?Set(${target}=\${${target}}\${IF($[\${LEN(\${${target}})}>0]?&:)}\${PWA_DEVICE_CONTACTS}))`);
  };
  const primaryTarget = (record) => (record.deviceKind === 'mobile' ? 'PWA_PRIMARY_CONTACTS' : 'PWA_CONTACTS');
  const lateTarget = (record) => (record.deviceKind === 'mobile' ? 'LATE_PRIMARY_CONTACTS' : 'LATE_CONTACTS');
  const renderedExtensions = [...new Set([...extensionOwners.keys(), ...policyByExtension.keys()])].sort();
  for (const extension of renderedExtensions) {
    const devices = records.filter(record => record.extension === extension);
    // A policy-only extension has no devices: its subroutine renders with an
    // empty contact scan, so a routed call enters the same wake window a
    // device-backed extension with no registered contact enters, then falls
    // through to voicemail instead of never reaching a subroutine at all.
    const policy = devices[0] || policyByExtension.get(extension);
    dialplan.push(`exten => ${extension},1,Set(PWA_CONTACTS=)`);
    if (['offline', 'do_not_disturb'].includes(policy.ringMode)) {
      dialplan.push(' same => n,Set(DIALSTATUS=CHANUNAVAIL)', ' same => n,Return()');
      continue;
    }
    if (policy.availabilitySource === 'schedule') {
      for (const day of DAYS) {
        const window = policy.availabilitySchedule?.[day];
        if (Array.isArray(window) && window.length === 2 && TIME.test(window[0]) && TIME.test(window[1]) && window[0] < window[1]) {
          // Asterisk time ranges include their final minute; app policy excludes it.
          const [hour, minute] = window[1].split(':').map(Number);
          const finalMinute = hour * 60 + minute - 1;
          const inclusiveEnd = `${String(Math.floor(finalMinute / 60)).padStart(2, '0')}:${String(finalMinute % 60).padStart(2, '0')}`;
          dialplan.push(` same => n,GotoIfTime(${window[0]}-${inclusiveEnd},${day},*,*,${policy.timezone}?available)`);
        }
      }
      dialplan.push(' same => n,Goto(unavailable)');
    }
    dialplan.push(' same => n(available),NoOp(Authenticated internal device ring group)');
    if (!callAlertToken) {
      dialplan.push(' same => n,Set(PWA_PRIMARY_CONTACTS=)');
      for (const record of devices) appendDeviceContacts(dialplan, record, primaryTarget(record));
      dialplan.push(
        ' same => n,ExecIf($[${LEN(${PWA_PRIMARY_CONTACTS})}>0]?Set(PWA_CONTACTS=${PWA_PRIMARY_CONTACTS}))',
        ' same => n,GotoIf($[${LEN(${PWA_CONTACTS})}=0]?unavailable)',
        ` same => n,Dial(\${PWA_CONTACTS},${policy.ringSeconds})`,
        ' same => n,Return()', ' same => n(unavailable),Set(DIALSTATUS=CHANUNAVAIL)', ' same => n,Return()');
      continue;
    }
    // The wake hook fires once for every routed call, before the first scan:
    // a registered device (e.g. an open desktop tab) must not stop the
    // owner's backgrounded phone from being woken. The hook is backgrounded
    // with a 2s transport cap and its output discarded, so it can never delay
    // or fail the call. The caller id is normalized to the call-alert
    // endpoint's accepted shapes (or 'unknown') before it is embedded in the
    // shell command, so trunk-controlled input cannot break out of the quoted
    // payload.
    const wakePayload = `'{"id":"'$(cat /proc/sys/kernel/random/uuid)'","extension":"\${EXTEN}","caller":"\${WAKE_CALLER}","createdAt":"\${STRFTIME(\${EPOCH},UTC,%Y-%m-%dT%H:%M:%SZ)}"}'`;
    dialplan.push(
      ' same => n,Set(WAKE_TRIES=0)',
      ' same => n,Set(WAKE_CALLER=${CALLERID(num)})',
      ' same => n,ExecIf($[${REGEX("^1[0-9]+$" ${WAKE_CALLER})} = 1 & ${LEN(${WAKE_CALLER})} = 11]?Set(WAKE_CALLER=+${WAKE_CALLER}))',
      ' same => n,ExecIf($[${REGEX("^[0-9]+$" ${WAKE_CALLER})} = 1 & ${LEN(${WAKE_CALLER})} = 10]?Set(WAKE_CALLER=+1${WAKE_CALLER}))',
      ' same => n,ExecIf($[${REGEX("^\\+[1-9][0-9]+$" ${WAKE_CALLER})} != 1 & ${REGEX("^[0-9]+$" ${WAKE_CALLER})} != 1]?Set(WAKE_CALLER=unknown))',
      ` same => n,System((curl -s -m 2 -o /dev/null -X POST -H 'Authorization: Bearer ${callAlertToken}' -H 'Content-Type: application/json' -d ${wakePayload} ${CALL_ALERT_URL} || wget -q -O /dev/null --header='Authorization: Bearer ${callAlertToken}' --header='Content-Type: application/json' --post-data=${wakePayload} ${CALL_ALERT_URL}) >/dev/null 2>&1 &)`,
      ` same => n(scan),Gosub(${SCAN_CONTEXT},\${EXTEN},1)`);
    // Device records change on every enrollment and reload the dialplan while
    // calls are in progress. The blocking steps (Wait, Dial) therefore live in
    // this fixed-shape block and the device-dependent scans in their own
    // non-blocking subroutines, so a reload never shifts the priority an
    // in-progress call resumes at. Empty scan: Ringing() gives the caller
    // ringback while the window waits for the woken device to register.
    dialplan.push(
      ' same => n,GotoIf($[${LEN(${PWA_CONTACTS})}>0]?dial)',
      ' same => n,Ringing()',
      ` same => n(wakewait),Wait(${WAKE_WAIT_SECONDS})`,
      ' same => n,Set(WAKE_TRIES=$[${WAKE_TRIES}+1])',
      ` same => n,GotoIf($[\${WAKE_TRIES}<${WAKE_MAX_TRIES}]?scan)`,
      ' same => n,Goto(unavailable)',
      devices.length
        ? ` same => n(dial),Set(PWA_CONTACTS=\${PWA_CONTACTS}&Local/\${EXTEN}@${LATE_CONTEXT})`
        : ' same => n(dial),NoOp(No device records to late-join)',
      ` same => n,Dial(\${PWA_CONTACTS},${policy.ringSeconds})`,
      ' same => n,Return()', ' same => n(unavailable),Set(DIALSTATUS=CHANUNAVAIL)', ' same => n,Return()');
    // Each scan flags the endpoints it found (by endpoint, not position, so a
    // re-enrolled device reordered by a reload is still recognized), and the
    // late-join leg rings only endpoints absent when Dial started.
    scans.push(`exten => ${extension},1,NoOp(Scan device contacts)`, ' same => n,Set(PWA_CONTACTS=)', ' same => n,Set(PWA_PRIMARY_CONTACTS=)');
    for (const record of devices) {
      appendDeviceContacts(scans, record, primaryTarget(record));
      scans.push(` same => n,Set(_${seenVariable(record.endpointId)}=\${IF($[\${LEN(\${PWA_DEVICE_CONTACTS})}>0]?1:0)})`);
    }
    scans.push(' same => n,ExecIf($[${LEN(${PWA_PRIMARY_CONTACTS})}>0]?Set(PWA_CONTACTS=${PWA_PRIMARY_CONTACTS}))',
      ' same => n,Return()');
    if (!devices.length) continue;
    // Late-join leg: rings alongside the registered devices and keeps
    // scanning for devices that were not registered when Dial started (the
    // woken phone). Its scan count is bounded by the ring time, and when
    // another device answers, Dial hangs this leg up.
    lateJoin.push(`exten => ${extension},1,Set(LATE_TRIES=0)`,
      ` same => n(scan),Wait(${WAKE_WAIT_SECONDS})`,
      ` same => n,Gosub(${LATE_SCAN_CONTEXT},\${EXTEN},1)`,
      ' same => n,GotoIf($[${LEN(${LATE_CONTACTS})}>0]?dial)',
      ' same => n,Set(LATE_TRIES=$[${LATE_TRIES}+1])',
      ` same => n,GotoIf($[\${LATE_TRIES}<${Math.ceil(policy.ringSeconds / WAKE_WAIT_SECONDS)}]?scan)`,
      ' same => n,Hangup()',
      ` same => n(dial),Dial(\${LATE_CONTACTS},${policy.ringSeconds})`,
      ' same => n,Hangup()');
    lateScans.push(`exten => ${extension},1,Set(LATE_CONTACTS=)`, ' same => n,Set(LATE_PRIMARY_CONTACTS=)');
    for (const record of devices) {
      lateScans.push(' same => n,Set(PWA_DEVICE_CONTACTS=)',
        ` same => n,ExecIf($["\${${seenVariable(record.endpointId)}}"!="1" & \${EPOCH}<${Math.floor(record.expiresAt / 1000)}]?Set(PWA_DEVICE_CONTACTS=\${PJSIP_DIAL_CONTACTS(${record.endpointId})}))`,
        ` same => n,ExecIf($[\${LEN(\${PWA_DEVICE_CONTACTS})}>0]?Set(${lateTarget(record)}=\${${lateTarget(record)}}\${IF($[\${LEN(\${${lateTarget(record)}})}>0]?&:)}\${PWA_DEVICE_CONTACTS}))`);
    }
    lateScans.push(' same => n,ExecIf($[${LEN(${LATE_PRIMARY_CONTACTS})}>0]?Set(LATE_CONTACTS=${LATE_PRIMARY_CONTACTS}))',
      ' same => n,Return()');
  }
  const rendered = new Set(renderedExtensions);
  const adminExtension = records[0]?.adminExtension || policies[0]?.adminExtension;
  if (!rendered.has('0') && adminExtension && rendered.has(adminExtension)) {
    dialplan.push(`exten => 0,1,Gosub(elevate-pwa-extensions,${adminExtension},1)`, ' same => n,Return()');
  }
  // Operator zero remains a valid subroutine even when every device lease has
  // expired. Return unavailable to the existing caller fallback, never a missing
  // dialplan target or a stale/unregistered device.
  if (!rendered.has('0') && !(adminExtension && rendered.has(adminExtension))) {
    dialplan.push('exten => 0,1,Set(PWA_CONTACTS=)', ' same => n,Set(DIALSTATUS=CHANUNAVAIL)', ' same => n,Return()');
  }
  if (scans.length) dialplan.push(`[${SCAN_CONTEXT}]`, ...scans);
  if (lateJoin.length) dialplan.push(`[${LATE_CONTEXT}]`, ...lateJoin, `[${LATE_SCAN_CONTEXT}]`, ...lateScans);
  return { pjsip: `${pjsip.join('\n')}\n`, dialplan: `${dialplan.join('\n')}\n` };
}

export function parseContacts(output, endpointId) {
  // Asterisk 20's top-level AOR table prints at most 41 characters, while our
  // identifiers contain 44. The CLI request uses the validated full identifier
  // and Asterisk retrieves it by exact ID; only the display column is clipped.
  const rows = [...output.matchAll(/^\s*Aor:\s+([A-Za-z0-9_-]+)\s+(\d+)\s*$/gm)];
  if (!ENDPOINT.test(endpointId) || rows.length !== 1 ||
      ![endpointId, endpointId.slice(0, 41)].includes(rows[0][1]) || rows[0][2] !== '1') {
    throw new ProvisioningError('asterisk_aor_unverified');
  }
  const contacts = output.split('\n').filter(line => line.trim().startsWith(`Contact:  ${endpointId}/`) ||
    new RegExp(`^\\s*Contact:\\s+${endpointId}/`).test(line));
  return { contactCount: contacts.length, reachableContactCount: contacts.filter(line => /\sAvail\s/.test(line)).length };
}

async function supabaseOwner(identity, config, fetchImpl) {
  const query = new URL('/rest/v1/communication_extensions', config.supabaseUrl);
  query.searchParams.set('id', `eq.${identity.extensionId}`);
  query.searchParams.set('profile_id', `eq.${identity.profileId}`);
  query.searchParams.set('select', 'id,profile_id,extension,enabled,webrtc_provider,ring_seconds,ring_mode,availability_source,availability_schedule,communication_workspaces!inner(phone_system_id,phone_systems!inner(admin_extension,timezone,status))');
  const response = await fetchImpl(query, {
    headers: { apikey: config.supabaseKey, authorization: `Bearer ${config.supabaseKey}` },
    signal: AbortSignal.timeout(10000), redirect: 'error',
  });
  if (!response.ok) throw new ProvisioningError('ownership_unavailable');
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length !== 1) throw new ProvisioningError('device_not_authorized', 403);
  const row = rows[0];
  if (!row.enabled || row.webrtc_provider !== 'asterisk' || !EXTENSION.test(row.extension) ||
      row.communication_workspaces?.phone_system_id !== config.phoneSystemId) {
    throw new ProvisioningError('device_not_authorized', 403);
  }
  const system = row.communication_workspaces.phone_systems;
  if (!system || system.status !== 'active' || !EXTENSION.test(system.admin_extension) || !/^[A-Za-z_]+(?:\/[A-Za-z_+-]+)+$/.test(system.timezone)) {
    throw new ProvisioningError('phone_system_configuration_invalid');
  }
  try { new Intl.DateTimeFormat('en-US', { timeZone: system.timezone }).format(); }
  catch { throw new ProvisioningError('phone_system_configuration_invalid'); }
  return { extension: row.extension, ringSeconds: Number.isInteger(row.ring_seconds) ? Math.max(5, Math.min(60, row.ring_seconds)) : 20,
    ringMode: row.ring_mode, availabilitySource: row.availability_source, availabilitySchedule: row.availability_schedule,
    adminExtension: system.admin_extension, timezone: system.timezone };
}

// The enabled-extension directory for this phone system, shaped as renderer
// policies (see validatePolicy). Returns null when the directory cannot be
// read, so callers keep the last known policies: the directory only widens
// rendering, while device authority stays fail-closed through supabaseOwner.
// Rows that fail the same validation supabaseOwner applies are skipped, so
// one malformed extension row cannot remove every other extension's route.
async function supabaseExtensionPolicies(config, fetchImpl) {
  const query = new URL('/rest/v1/communication_extensions', config.supabaseUrl);
  query.searchParams.set('enabled', 'eq.true');
  query.searchParams.set('webrtc_provider', 'eq.asterisk');
  query.searchParams.set('select', 'id,profile_id,extension,ring_seconds,ring_mode,availability_source,availability_schedule,communication_workspaces!inner(phone_system_id,phone_systems!inner(admin_extension,timezone,status))');
  let rows;
  try {
    const response = await fetchImpl(query, {
      headers: { apikey: config.supabaseKey, authorization: `Bearer ${config.supabaseKey}` },
      signal: AbortSignal.timeout(10000), redirect: 'error',
    });
    if (!response.ok) return null;
    rows = await response.json();
  } catch { return null; }
  if (!Array.isArray(rows)) return null;
  const policies = [];
  for (const row of rows) {
    const system = row.communication_workspaces?.phone_systems;
    if (row.communication_workspaces?.phone_system_id !== config.phoneSystemId ||
        !UUID.test(row.id || '') || !UUID.test(row.profile_id || '') || !EXTENSION.test(row.extension || '') ||
        !system || system.status !== 'active' || !EXTENSION.test(system.admin_extension || '') ||
        !/^[A-Za-z_]+(?:\/[A-Za-z_+-]+)+$/.test(system.timezone || '') ||
        !['ring', 'vibrate', 'silent', 'do_not_disturb', 'offline'].includes(row.ring_mode) ||
        !['manual', 'schedule'].includes(row.availability_source)) continue;
    try { new Intl.DateTimeFormat('en-US', { timeZone: system.timezone }).format(); } catch { continue; }
    policies.push({ extensionId: row.id.toLowerCase(), profileId: row.profile_id.toLowerCase(), extension: row.extension,
      ringSeconds: Number.isInteger(row.ring_seconds) ? Math.max(5, Math.min(60, row.ring_seconds)) : 20,
      ringMode: row.ring_mode, availabilitySource: row.availability_source, availabilitySchedule: row.availability_schedule,
      adminExtension: system.admin_extension, timezone: system.timezone });
  }
  return policies;
}

async function confirmActiveDevice(identity, endpointId, config, fetchImpl) {
  const query = new URL('/rest/v1/phone_webrtc_devices', config.supabaseUrl);
  for (const [field, value] of Object.entries({ profile_id: identity.profileId, device_id: identity.deviceId,
    extension_id: identity.extensionId, status: 'active', provider_credential_id: endpointId })) {
    query.searchParams.set(field, `eq.${value}`);
  }
  query.searchParams.set('select', 'id');
  const response = await fetchImpl(query, { headers: { apikey: config.supabaseKey, authorization: `Bearer ${config.supabaseKey}` },
    signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!response.ok) throw new ProvisioningError('device_authorization_unavailable');
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length !== 1) throw new ProvisioningError('device_not_authorized', 403);
}

async function defaultCommand(container, command) {
  try {
    const { stdout } = await execFileAsync('/usr/bin/docker', ['exec', container, 'asterisk', '-rx', command], {
      timeout: 15000, maxBuffer: 1024 * 1024,
    });
    return stdout;
  } catch {
    // Never expose exec error objects: their stdout/stderr may contain credentials.
    throw new ProvisioningError('asterisk_command_failed');
  }
}

async function reloadAsterisk(command, wait) {
  for (const operation of ['module reload res_pjsip.so', 'dialplan reload']) {
    for (let attempt = 0; ; attempt++) {
      const output = await command(operation);
      if (/no such (?:command|module)|does not support reloads|not properly initialized/i.test(output)) {
        throw new ProvisioningError('asterisk_reload_failed');
      }
      if (!/unable to reload|failed to reload|reported a reload failure|reload already in progress/i.test(output)) break;
      if (attempt >= 2) throw new ProvisioningError('asterisk_reload_failed');
      await wait(250 * (attempt + 1));
    }
  }
}

export function createProvisioner(config, dependencies = {}) {
  if (!config.token || Buffer.byteLength(config.token) < 32 || !UUID.test(config.phoneSystemId || '') ||
      new URL(config.supabaseUrl).protocol !== 'https:' || !config.supabaseKey ||
      !/^[A-Za-z0-9_.-]+$/.test(config.container || '') || !Number.isInteger(config.asteriskGid) || config.asteriskGid < 0 ||
      config.sipDomain !== 'phone.elevateforhumanity.org' || config.wsUrl !== 'wss://phone.elevateforhumanity.org/ws' ||
      !path.isAbsolute(config.generatedRoot || '')) throw new Error('Invalid PBX provisioning configuration');
  const fetchImpl = dependencies.fetch || fetch;
  const now = dependencies.now || Date.now;
  const failure = (operation, phase, error) => reportFailure(operation, phase, error, dependencies.writeFailure);
  const wait = dependencies.wait || sleep;
  const command = dependencies.command || (value => defaultCommand(config.container, value));
  const owner = identity => supabaseOwner(identity, config, fetchImpl);
  let records = [];
  let extensionPolicies = [];
  let queue = Promise.resolve();
  let initialized = false;
  let quarantined = false;

  // Stored device presence in Supabase is reconciled from the
  // provisioner's own lease evidence: once a device's lease has expired,
  // Asterisk no longer treats it as a live registration, so a database
  // row still claiming registered/connected for that endpoint is stale.
  // The write is guarded by last_seen_at — a device the app saw within
  // its 120-second freshness window is never contradicted — and it is
  // best-effort: a failed correction is reported, never fatal. An
  // endpoint counts as reconciled only when the correction is confirmed
  // (the guarded write matched, or no live row remains); an endpoint
  // whose row was seen inside the freshness window is retried once the
  // window lapses instead of being marked done and forgotten.
  const staleMarked = new Set();
  const stalePending = new Map();
  const STALE_RETRY_MS = 125000;
  const markDevicesStale = dependencies.markDevicesStale || (async endpoints => {
    const cutoff = new Date(now() - 120000).toISOString();
    const headers = { apikey: config.supabaseKey, authorization: `Bearer ${config.supabaseKey}`, 'content-type': 'application/json' };
    const confirmed = [];
    for (const endpointId of endpoints) {
      const query = new URL('/rest/v1/phone_webrtc_devices', config.supabaseUrl);
      query.searchParams.set('provider', 'eq.asterisk');
      query.searchParams.set('provider_credential_id', `eq.${endpointId}`);
      query.searchParams.set('status', 'eq.active');
      query.searchParams.set('last_seen_at', `lt.${cutoff}`);
      const response = await fetchImpl(query, {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({ registration_state: 'unregistered', connection_state: 'disconnected' }),
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error('device_presence_reconciliation_failed');
      const updated = await response.json().catch(() => []);
      if (Array.isArray(updated) && updated.length) { confirmed.push(endpointId); continue; }
      // The guarded write matched nothing: either no live row remains
      // (nothing stale to correct — confirmed) or the row was seen inside
      // the freshness window and becomes correctable only once that
      // window lapses (unconfirmed — the caller retries it later).
      const check = new URL('/rest/v1/phone_webrtc_devices', config.supabaseUrl);
      check.searchParams.set('provider', 'eq.asterisk');
      check.searchParams.set('provider_credential_id', `eq.${endpointId}`);
      check.searchParams.set('status', 'eq.active');
      check.searchParams.set('select', 'last_seen_at');
      const checkResponse = await fetchImpl(check, {
        headers,
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      if (!checkResponse.ok) throw new Error('device_presence_reconciliation_failed');
      const rows = await checkResponse.json().catch(() => null);
      if (!Array.isArray(rows)) throw new Error('device_presence_reconciliation_failed');
      if (!rows.length) confirmed.push(endpointId);
    }
    return confirmed;
  });
  async function reconcileStaleDevicePresence(expiredRecords = []) {
    for (const record of records) if (record.expiresAt > now()) {
      staleMarked.delete(record.endpointId);
      stalePending.delete(record.endpointId);
    }
    // The caller snapshots expired records BEFORE pruning replaces the
    // record set: an expired endpoint dropped from the set because a
    // sibling device keeps its extension covered must still have its
    // stored presence reconciled.
    const due = [];
    for (const record of expiredRecords) {
      if (record.expiresAt <= now() && !staleMarked.has(record.endpointId) && !stalePending.has(record.endpointId) && !due.includes(record.endpointId))
        due.push(record.endpointId);
    }
    for (const [endpointId, retryAt] of stalePending) {
      if (retryAt <= now() && !staleMarked.has(endpointId) && !due.includes(endpointId))
        due.push(endpointId);
    }
    if (!due.length) return;
    try {
      const confirmed = await markDevicesStale(due);
      // Injected doubles that return nothing keep the historical
      // contract: every endpoint they were handed counts as confirmed.
      const confirmedSet = confirmed === undefined ? new Set(due) : new Set(confirmed);
      for (const endpointId of due) {
        if (confirmedSet.has(endpointId)) {
          staleMarked.add(endpointId);
          stalePending.delete(endpointId);
        } else {
          stalePending.set(endpointId, now() + STALE_RETRY_MS);
        }
      }
    } catch (error) { failure('presence-reconciliation', 'mark-stale', error); }
  }

  function serialize(operation) {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  }

  async function protect(filename, mode) {
    await chmod(filename, mode);
    await chown(filename, process.getuid(), config.asteriskGid);
  }

  async function inspect(record) {
    const text = await command(`pjsip show endpoint ${record.endpointId}`);
    if (!new RegExp(`Endpoint:\\s+${record.endpointId}(?:[ /]|$)`, 'm').test(text) ||
        !/context\s*:\s*elevate-pwa\s/.test(text) ||
        !new RegExp(`auth\\s*:\\s*${record.endpointId}-auth\\s`).test(text) ||
        !new RegExp(`aors\\s*:\\s*${record.endpointId}\\s`).test(text) ||
        !/media_encryption\s*:\s*dtls\s/.test(text)) {
      throw new ProvisioningError('asterisk_endpoint_unverified');
    }
    const status = parseContacts(await command(`pjsip show aor ${record.endpointId}`), record.endpointId);
    const plan = await command(`dialplan show ${record.extension}@elevate-pwa-extensions`);
    // With call wake rendered, the contact lookup lives in the scan subroutine.
    const dialPlan = plan.includes(`Gosub(${SCAN_CONTEXT},`)
      ? await command(`dialplan show ${record.extension}@${SCAN_CONTEXT}`) : plan;
    if (!plan.includes('elevate-pwa-extensions') ||
        (!['offline', 'do_not_disturb'].includes(record.ringMode) && !dialPlan.includes('PJSIP_DIAL_CONTACTS(' + record.endpointId + ')')) ||
        /no such|not exist/i.test(plan)) throw new ProvisioningError('asterisk_dialplan_unverified');
    return status;
  }

  async function reloadAndVerify(next, removed = []) {
    await reloadAsterisk(command, wait);
    // Asterisk acknowledges the reload before its configuration workers finish.
    // Verify actual objects, with a bounded settling period for apply AND rollback.
    for (let attempt = 0; ; attempt++) {
      try {
        await inspectOperator(next);
        for (const record of next) await inspect(record);
        for (const record of removed) {
          const endpoint = await command(`pjsip show endpoint ${record.endpointId}`);
          if (!/unable to find object|not found|no such/i.test(endpoint)) throw new ProvisioningError('asterisk_revocation_unverified');
        }
        return;
      } catch (error) {
        if (attempt >= 11 || !['asterisk_endpoint_unverified', 'asterisk_aor_unverified',
          'asterisk_dialplan_unverified', 'asterisk_revocation_unverified'].includes(error.code)) throw error;
        await wait(250);
      }
    }
  }

  async function inspectOperator(next) {
    const plan = await command('dialplan show 0@elevate-pwa-extensions');
    const adminExtension = next[0]?.adminExtension || extensionPolicies[0]?.adminExtension;
    const admin = adminExtension && (next.some(record => record.extension === adminExtension) ||
      extensionPolicies.some(policy => policy.extension === adminExtension));
    const direct = next.some(record => record.extension === '0') ||
      extensionPolicies.some(policy => policy.extension === '0');
    const expected = !direct && admin
      ? `Gosub(elevate-pwa-extensions,${adminExtension},1)`
      : 'Set(PWA_CONTACTS=)';
    if (!plan.includes('elevate-pwa-extensions') || !plan.includes(expected) ||
        /no such|not exist/i.test(plan) ||
        (!direct && !admin && (!plan.includes('Set(DIALSTATUS=CHANUNAVAIL)') || !plan.includes('Return()')))) {
      throw new ProvisioningError('asterisk_dialplan_unverified');
    }
  }

  async function apply(next, operation) {
    const rendered = renderConfiguration(next, { callAlertToken: config.token, extensionPolicies });
    const current = path.join(config.generatedRoot, 'current');
    let previous;
    try { previous = await readlink(current); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const generation = `generation-${randomBytes(12).toString('hex')}`;
    const directory = path.join(config.generatedRoot, generation);
    await mkdir(directory, { mode: 0o750 });
    await protect(directory, 0o750);
    for (const [name, contents, mode] of [
      ['pjsip.conf', rendered.pjsip, 0o640], ['extensions.conf', rendered.dialplan, 0o640],
      ['state.json', JSON.stringify(next), 0o600],
    ]) {
      await writeFile(path.join(directory, name), contents, { mode, flag: 'wx' });
      await protect(path.join(directory, name), mode);
    }
    const link = path.join(config.generatedRoot, `pending-${randomBytes(12).toString('hex')}`);
    await symlink(generation, link);
    await rename(link, current);
    try {
      await reloadAndVerify(next, records.filter(record => !next.some(candidate => candidate.endpointId === record.endpointId)));
      records = next;
    } catch (error) {
      failure(operation, 'apply', error);
      try {
        if (previous) { await symlink(previous, link); await rename(link, current); }
        else await rm(current);
        const removed = next.filter(record => !records.some(candidate => candidate.endpointId === record.endpointId));
        try {
          await reloadAndVerify(records, removed);
        } catch {
          // One bounded retry before the latch: the rollback reuses the same
          // docker-exec channel seconds after the apply failure, so a
          // transient Asterisk/docker disturbance spanning both attempts
          // must not quarantine the service by itself. A genuinely broken
          // rollback fails twice and latches exactly as before; the failure
          // is journaled once, for the final attempt only.
          await wait(250);
          await reloadAndVerify(records, removed);
        }
      } catch (rollbackError) {
        failure(operation, 'rollback', rollbackError);
        quarantined = true;
        throw new ProvisioningError('asterisk_rollback_failed');
      }
      await rm(directory, { recursive: true, force: true });
      // ProvisioningError codes are fixed constants; preserve the verified
      // failure stage after rollback without reflecting CLI output or secrets.
      throw error instanceof ProvisioningError ? error : new ProvisioningError('asterisk_configuration_rejected');
    }
    // Retain only the active and previous generations for rollback. These are
    // service-owned files; production call records and voicemail are untouched.
    // Cleanup cannot turn an applied credential into a failed API response:
    // listing the directory is part of cleanup, so its failure is isolated too.
    const generations = await readdir(config.generatedRoot).catch(() => []);
    for (const name of generations) {
      if (/^generation-[0-9a-f]{24}$/.test(name) && name !== generation && name !== previous) {
        await rm(path.join(config.generatedRoot, name), { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  async function initialize() {
    await mkdir(config.generatedRoot, { recursive: true, mode: 0o750 });
    await protect(config.generatedRoot, 0o750);
    try {
      const generation = await readlink(path.join(config.generatedRoot, 'current'));
      if (!/^generation-[0-9a-f]{24}$/.test(generation)) throw new ProvisioningError('invalid_generation');
      records = JSON.parse(await readFile(path.join(config.generatedRoot, generation, 'state.json'), 'utf8'));
      if (!Array.isArray(records)) throw new ProvisioningError('invalid_stored_state');
      records = records.map(validateRecord);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    // Reconcile crash recovery before accepting new credentials. Fail closed if
    // Supabase cannot confirm authority; never silently overwrite existing state.
    await reconcile();
    initialized = true;
  }

  // A lapsed lease must not erase the extension from the dialplan: the
  // call-wake window lives in the extension's subroutine, which is rendered
  // only while a record exists, so dropping the last record of an extension
  // makes a closed app unreachable — the exact failure the wake window was
  // built to prevent. Retain the most recently expired record per extension
  // as a dormant record. It renders the subroutine (and the wake hook) but
  // contributes no contacts, because the render gates every contact behind
  // the lease expiry; a device that registers mid-window is found by the
  // next scan on the same deterministic endpoint. Pruning is mechanical and
  // retains without an owner lookup; reconciliation (the authoritative
  // pass) re-verifies ownership and refreshes owner policy on the retained
  // record, so a disabled or reassigned extension still loses its record
  // within one reconcile cycle.
  async function withDormant(candidates, active, verify) {
    const covered = new Set(active.map(record => record.extension));
    const dormant = new Map();
    for (const record of candidates) {
      if (record.expiresAt > now() || covered.has(record.extension)) continue;
      const current = dormant.get(record.extension);
      if (!current || record.expiresAt > current.expiresAt) dormant.set(record.extension, record);
    }
    const retained = [];
    for (const record of dormant.values()) {
      if (!verify) { retained.push(record); continue; }
      try {
        retained.push({ ...record, ...await owner(record) });
      } catch (error) {
        if (error.code !== 'device_not_authorized') throw error;
      }
    }
    return [...active, ...retained];
  }

  async function pruneExpired() {
    return serialize(async () => {
      if (quarantined) throw new ProvisioningError('provisioner_quarantined');
      if (!records.some(record => record.expiresAt <= now())) return;
      const expired = records.filter(record => record.expiresAt <= now());
      const active = records.filter(record => record.expiresAt > now());
      const next = await withDormant(records, active, false);
      if (JSON.stringify(next) !== JSON.stringify(records)) await apply(next, 'expiry');
      await reconcileStaleDevicePresence(expired);
    });
  }

  async function reconcile() {
    return serialize(async () => {
      if (quarantined) throw new ProvisioningError('provisioner_quarantined');
      // Refresh the extension directory so a newly enabled extension gains
      // its ring subroutine within one reconcile cycle and a disabled one
      // loses it, without waiting for a holder to provision a device.
      const directory = await supabaseExtensionPolicies(config, fetchImpl);
      const policiesChanged = !!directory && JSON.stringify(directory) !== JSON.stringify(extensionPolicies);
      if (directory) extensionPolicies = directory;
      const expiredAtEntry = records.filter(record => record.expiresAt <= now());
      const active = [];
      for (const record of records) {
        if (record.expiresAt <= now()) continue;
        try { active.push({ ...record, ...await owner(record) }); }
        catch (error) { if (error.code !== 'device_not_authorized') throw error; }
      }
      const next = await withDormant(records, active, true);
      // A fresh or older empty generation still needs the operator subroutine.
      // Materialize the current renderer once at startup, even with no leases;
      // an empty record comparison alone cannot detect missing dialplan code.
      if (!initialized || policiesChanged || JSON.stringify(next) !== JSON.stringify(records)) await apply(next, 'reconciliation');
      else {
        await inspectOperator(records);
        for (const record of records) await inspect(record);
      }
      await reconcileStaleDevicePresence(expiredAtEntry);
    });
  }

  async function operate(action, input) {
    const identity = validateIdentity(input);
    return serialize(async () => {
      if (!initialized || quarantined) throw new ProvisioningError('provisioner_unavailable');
      const metadata = await owner(identity);
      const endpointId = endpointFor(identity);
      let existing = records.find(record => record.endpointId === endpointId);
      if (existing && existing.extensionId !== identity.extensionId) throw new ProvisioningError('device_assignment_conflict', 409);
      if (action === 'status') {
        if (existing && existing.expiresAt <= now()) {
          await apply(records.filter(record => record.endpointId !== endpointId), action); existing = undefined;
        }
        if (existing) {
          await confirmActiveDevice(identity, endpointId, config, fetchImpl);
          const refreshed = { ...existing, ...metadata };
          if (existing.expiresAt - now() < LEASE_MS / 2) refreshed.expiresAt = now() + LEASE_MS;
          if (JSON.stringify(refreshed) !== JSON.stringify(existing)) {
            await apply(records.map(record => record.endpointId === endpointId ? refreshed : record), action); existing = refreshed;
          }
        }
        const status = existing ? await inspect(existing) : { contactCount: 0, reachableContactCount: 0 };
        return { provider: 'asterisk', endpointId, registered: status.contactCount > 0, ...status,
          connectionState: status.reachableContactCount > 0 ? 'connected' : 'disconnected', observedAt: new Date(now()).toISOString(),
          expiresAt: existing ? new Date(existing.expiresAt).toISOString() : null };
      }
      if (action === 'revoke') {
        if (existing) await apply(records.filter(record => record.endpointId !== endpointId), action);
        return { provider: 'asterisk', endpointId, revoked: true, observedAt: new Date().toISOString() };
      }
      if (records.filter(record => record.profileId === identity.profileId).length >= 10 && !existing) {
        throw new ProvisioningError('device_limit_reached', 409);
      }
      // A re-provision refreshes the device kind the browser reports now:
      // a record provisioned before device priority existed (or from a
      // different browser class) must not keep a stale kind forever.
      const record = existing ? { ...existing, ...metadata, deviceKind: identity.deviceKind, expiresAt: now() + LEASE_MS } : {
        ...identity, ...metadata, endpointId, password: randomBytes(32).toString('base64url'), expiresAt: now() + LEASE_MS,
      };
      if (!existing || JSON.stringify(record) !== JSON.stringify(existing)) {
        await apply([...records.filter(candidate => candidate.endpointId !== endpointId), record], action);
      } else await inspect(existing);
      return { provider: 'asterisk', endpointId, sipUsername: endpointId, sipPassword: record.password,
        sipDomain: config.sipDomain, wsUrl: config.wsUrl, extensionId: identity.extensionId, extension: record.extension,
        registrationState: 'unregistered', connectionState: 'disconnected', expiresAt: new Date(record.expiresAt).toISOString() };
    });
  }

  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'application/json');
    const reply = (status, value) => { response.statusCode = status; response.end(JSON.stringify(value)); };
    const authorization = Buffer.from(request.headers.authorization || '');
    const expected = Buffer.from(`Bearer ${config.token}`);
    if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) {
      request.resume(); return reply(401, { error: 'unauthorized' });
    }
    const actions = new Map([
      ['/internal/pbx/devices', 'provision'], ['/internal/pbx/devices/status', 'status'], ['/internal/pbx/devices/revoke', 'revoke'],
    ]);
    if (request.method !== 'POST' || !actions.has(request.url)) { request.resume(); return reply(404, { error: 'not_found' }); }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
      request.resume(); return reply(415, { error: 'json_required' });
    }
    try {
      const chunks = []; let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 4096) throw new ProvisioningError('request_too_large', 413);
        chunks.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { throw new ProvisioningError('invalid_json', 400); }
      reply(200, await operate(actions.get(request.url), input));
    } catch (error) {
      failure(actions.get(request.url), 'request', error);
      reply(error instanceof ProvisioningError ? error.status : 503,
        { error: error instanceof ProvisioningError ? error.code : 'provisioner_unavailable' });
    }
  });
  // A verified apply can legitimately outlast 15s: reload settling retries in
  // reloadAndVerify, doubled by a rollback, are many sequential Asterisk
  // readbacks. Match the 60s the HTTPS proxy in front of this service already
  // allows so a slow success is never cut off at the socket and misreported
  // to the caller as a provisioning failure.
  server.requestTimeout = 60000;
  server.headersTimeout = 10000;
  return { server, initialize, reconcile, pruneExpired };
}

async function secretFromGoogle(version) {
  if (!SECRET_VERSION.test(version || '')) throw new Error('Invalid Google Secret Manager resource');
  const metadata = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
    headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5000), redirect: 'error',
  });
  if (!metadata.ok) throw new Error('Google workload identity unavailable');
  const { access_token: accessToken } = await metadata.json();
  const response = await fetch(`https://secretmanager.googleapis.com/v1/${version}:access`, {
    headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10000), redirect: 'error',
  });
  if (!response.ok) throw new Error('Google Secret Manager access failed');
  const body = await response.json();
  if (!body.payload?.data) throw new Error('Google secret payload missing');
  return Buffer.from(body.payload.data, 'base64').toString('utf8').trim();
}

async function main() {
  if (process.argv.includes('--invalidate')) {
    // systemd invokes this after any process exit, including SIGKILL. Removing only
    // this service's include symlink prevents stale auth objects surviving a stopped
    // lease reconciler. Existing call dialogs are not hung up by PJSIP reload.
    const root = process.env.PBX_GENERATED_ROOT;
    const container = process.env.PBX_ASTERISK_CONTAINER;
    if (!path.isAbsolute(root || '') || !/^[A-Za-z0-9_.-]+$/.test(container || '')) throw new Error('Invalid cleanup configuration');
    await rm(path.join(root, 'current'), { force: true });
    await reloadAsterisk(cmd => defaultCommand(container, cmd), delay => new Promise(resolve => setTimeout(resolve, delay)));
    const endpoints = await defaultCommand(container, 'pjsip show endpoints');
    if (/Endpoint:\s+pwa-[0-9a-f]{40}/.test(endpoints)) throw new Error('Cleanup endpoint removal unverified');
    return;
  }
  const service = createProvisioner({
    token: await secretFromGoogle(process.env.PBX_PROVISIONING_TOKEN_SECRET),
    supabaseKey: await secretFromGoogle(process.env.SUPABASE_SERVICE_ROLE_KEY_SECRET),
    supabaseUrl: process.env.SUPABASE_URL, phoneSystemId: process.env.PBX_PHONE_SYSTEM_ID,
    sipDomain: 'phone.elevateforhumanity.org', wsUrl: 'wss://phone.elevateforhumanity.org/ws',
    container: process.env.PBX_ASTERISK_CONTAINER, asteriskGid: Number(process.env.PBX_ASTERISK_GID),
    generatedRoot: process.env.PBX_GENERATED_ROOT,
  });
  await service.initialize();
  service.server.listen(8090, '127.0.0.1');
  const timer = setInterval(() => service.reconcile().catch(error => {
    reportFailure('reconciliation', 'timer', error);
  }), 60000);
  const expiryTimer = setInterval(() => service.pruneExpired().catch(error => {
    reportFailure('expiry', 'timer', error);
    process.stderr.write('PBX expired-credential revocation failed; investigate immediately.\n');
  }), 5000);
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
    clearInterval(timer); clearInterval(expiryTimer); service.server.close();
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(() => { process.stderr.write('PBX provisioner startup failed. No credentials were logged.\n'); process.exitCode = 1; });
}
