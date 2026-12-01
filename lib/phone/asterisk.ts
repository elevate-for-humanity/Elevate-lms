import 'server-only';

import { createHmac } from 'node:crypto';
import { usesGooglePhoneBindings } from './runtime-authority';

export type DeviceIdentity = { profileId: string; deviceId: string; extensionId: string; deviceKind?: 'mobile' | 'desktop' };
type AsteriskCredential = {
  provider: 'asterisk';
  endpointId: string;
  sipUsername: string;
  sipPassword: string;
  sipDomain: string;
  wsUrl: string;
  extensionId: string;
  extension: string;
};
export type AsteriskRegistration = {
  provider: 'asterisk';
  registered: boolean;
  connectionState: 'connected' | 'disconnected';
  contactCount: number;
  reachableContactCount: number;
  observedAt: string;
  /**
   * False when the provisioner holds no lease for the device at all (the
   * lease expired and its record was removed). No heartbeat can succeed in
   * that state — the device must re-provision before it can register.
   */
  provisioned: boolean;
};

export type PhoneConnectionFailureCode =
  | 'PHONE_RUNTIME_BINDINGS_MISSING'
  | 'PHONE_CONTROL_NOT_CONFIGURED'
  | 'PHONE_CONTROL_AUTH_FAILED'
  | 'PHONE_DEVICE_NOT_AUTHORIZED'
  | 'PHONE_CONTROL_TIMEOUT'
  | 'PHONE_CONTROL_UNREACHABLE'
  | 'PHONE_PROVISIONER_UNAVAILABLE'
  | 'PHONE_DEVICE_LIMIT_REACHED'
  | 'PHONE_DEVICE_ASSIGNMENT_CONFLICT'
  | 'PHONE_CONTROL_REJECTED'
  | 'PHONE_CONTROL_RESPONSE_INVALID';

const FAILURE_MESSAGES: Record<PhoneConnectionFailureCode, string> = {
  PHONE_RUNTIME_BINDINGS_MISSING:
    'The phone service requires Google Secret Manager runtime bindings.',
  PHONE_CONTROL_NOT_CONFIGURED: 'The phone provisioning service is not configured.',
  PHONE_DEVICE_NOT_AUTHORIZED: 'This phone device is not authorized for the assigned extension.',
  PHONE_CONTROL_AUTH_FAILED:
    'The dashboard could not authenticate with the phone provisioning service.',
  PHONE_CONTROL_TIMEOUT: 'The phone provisioning service timed out.',
  PHONE_CONTROL_UNREACHABLE: 'The dashboard could not reach the phone provisioning service.',
  PHONE_PROVISIONER_UNAVAILABLE:
    'The phone provisioning service is unavailable. The phone server needs attention.',
  PHONE_DEVICE_LIMIT_REACHED:
    'The phone device limit has been reached. Review existing devices before connecting another.',
  PHONE_DEVICE_ASSIGNMENT_CONFLICT: 'This phone device has a conflicting extension assignment.',
  PHONE_CONTROL_REJECTED: 'The phone provisioning service could not verify this device.',
  PHONE_CONTROL_RESPONSE_INVALID: 'The phone provisioning service returned an invalid response.',
};

export class PhoneConnectionError extends Error {
  constructor(public readonly code: PhoneConnectionFailureCode) {
    super(FAILURE_MESSAGES[code]);
  }
}

export function phoneConnectionFailure(cause: unknown) {
  const code = cause instanceof PhoneConnectionError ? cause.code : 'PHONE_CONTROL_REJECTED';
  return { code, error: FAILURE_MESSAGES[code] };
}

// Only the server calls this control plane. Never reflect its raw responses,
// credentials, addresses or exception messages into the dashboard.
async function controlRequest<T>(path: string, identity: DeviceIdentity): Promise<T> {
  if (process.env.NODE_ENV === 'production' && !usesGooglePhoneBindings()) {
    throw new PhoneConnectionError('PHONE_RUNTIME_BINDINGS_MISSING');
  }
  let base: URL;
  try {
    base = new URL(process.env.PBX_CONTROL_URL || 'https://phone.elevateforhumanity.org');
  } catch {
    throw new PhoneConnectionError('PHONE_CONTROL_NOT_CONFIGURED');
  }
  const token = process.env.PBX_PROVISIONING_TOKEN || '';
  if (base.protocol !== 'https:' || base.username || base.password || token.length < 32) {
    throw new PhoneConnectionError('PHONE_CONTROL_NOT_CONFIGURED');
  }
  let response: Response;
  try {
    response = await fetch(new URL(`/internal/pbx/devices${path}`, base), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(identity),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch (cause) {
    throw new PhoneConnectionError(
      cause instanceof Error && cause.name === 'TimeoutError'
        ? 'PHONE_CONTROL_TIMEOUT'
        : 'PHONE_CONTROL_UNREACHABLE',
    );
  }
  if (!response.ok) {
    if (response.status === 401) throw new PhoneConnectionError('PHONE_CONTROL_AUTH_FAILED');
    if (response.status === 403) throw new PhoneConnectionError('PHONE_DEVICE_NOT_AUTHORIZED');
    if (response.status >= 500) throw new PhoneConnectionError('PHONE_PROVISIONER_UNAVAILABLE');
    if (response.status === 409) {
      // Only these two fixed service codes are accepted, never arbitrary text.
      const body = await response.json().catch(() => null);
      if (body?.error === 'device_limit_reached')
        throw new PhoneConnectionError('PHONE_DEVICE_LIMIT_REACHED');
      if (body?.error === 'device_assignment_conflict')
        throw new PhoneConnectionError('PHONE_DEVICE_ASSIGNMENT_CONFLICT');
    }
    throw new PhoneConnectionError('PHONE_CONTROL_REJECTED');
  }
  try {
    return await response.json();
  } catch {
    throw new PhoneConnectionError('PHONE_CONTROL_RESPONSE_INVALID');
  }
}

export function deviceIceServers(endpointId: string, now = Date.now()): RTCIceServer[] {
  const servers: RTCIceServer[] = [];
  const stun = (process.env.PBX_STUN_URLS || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  if (stun.some((url) => !/^stuns?:[^\s]+$/.test(url)))
    throw new Error('The phone STUN configuration is invalid.');
  if (stun.length) servers.push({ urls: stun });
  const turn = (process.env.PBX_TURN_URLS || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  if (turn.length) {
    const secret = process.env.PBX_TURN_SHARED_SECRET || '';
    if (secret.length < 32 || turn.some((url) => !/^turns?:[^\s]+$/.test(url))) {
      throw new Error('The phone TURN configuration is incomplete.');
    }
    // Coturn REST credentials are scoped to this endpoint and expire in an hour.
    const username = `${Math.floor(now / 1000) + 3600}:${endpointId}`;
    servers.push({
      urls: turn,
      username,
      credential: createHmac('sha1', secret).update(username).digest('base64'),
    });
  }
  return servers;
}

export function asteriskDeviceId(deviceId: string) {
  return `asterisk_${deviceId}`;
}

export async function provisionAsteriskDevice(db: any, identity: DeviceIdentity) {
  const credential = await controlRequest<AsteriskCredential>('', identity);
  const ws = new URL(credential.wsUrl);
  if (
    credential.provider !== 'asterisk' ||
    credential.extensionId !== identity.extensionId ||
    !/^pwa-[a-f0-9]{32,64}$/.test(credential.endpointId) ||
    credential.sipUsername !== credential.endpointId ||
    credential.sipDomain !== 'phone.elevateforhumanity.org' ||
    !/^[A-Za-z0-9_-]{32,128}$/.test(credential.sipPassword) ||
    !/^[a-z0-9.-]+$/i.test(credential.sipDomain) ||
    ws.protocol !== 'wss:' ||
    ws.hostname !== credential.sipDomain ||
    ws.username ||
    ws.password ||
    ws.pathname !== '/ws' ||
    ws.search ||
    ws.hash
  )
    throw new Error('The independent phone service returned an invalid device credential.');
  const iceServers = deviceIceServers(credential.endpointId);
  // A token is re-issued on every connect, reconnect and recovery attempt.
  // Refreshing the credential binding must not erase a live device's
  // verified presence before the replacement registration exists: for an
  // existing row only the credential fields change here, and the heartbeat
  // route writes presence once the new registration is actually verified.
  // A reconnect that then fails leaves the row exactly as it was instead
  // of strictly worse. Only a genuinely new device starts from the
  // unverified/offline state.
  const { data: existingRows, error: updateError } = await db
    .from('phone_webrtc_devices')
    .update({
      extension_id: identity.extensionId,
      provider_credential_id: credential.endpointId,
      sip_username: credential.sipUsername,
      status: 'active',
      updated_at: new Date().toISOString(),
    })
    .eq('profile_id', identity.profileId)
    .eq('device_id', identity.deviceId)
    .select('id');
  if (updateError) throw new Error('The independent phone device could not be saved.');
  if (!existingRows || existingRows.length === 0) {
    const { error } = await db.from('phone_webrtc_devices').upsert(
      {
        extension_id: identity.extensionId,
        profile_id: identity.profileId,
        device_id: identity.deviceId,
        provider: 'asterisk',
        provider_credential_id: credential.endpointId,
        sip_username: credential.sipUsername,
        status: 'active',
        registration_state: 'unregistered',
        connection_state: 'disconnected',
        last_seen_at: null,
        registration_verified_at: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'profile_id,device_id' },
    );
    if (error) throw new Error('The independent phone device could not be saved.');
  }
  return { ...credential, iceServers };
}

export async function asteriskDeviceStatus(
  identity: DeviceIdentity,
): Promise<AsteriskRegistration> {
  const result = await controlRequest<AsteriskRegistration & { expiresAt?: string | null }>(
    '/status',
    identity,
  );
  const age = Date.now() - Date.parse(result.observedAt);
  if (result.provider !== 'asterisk' || !Number.isFinite(age) || age < -5_000 || age > 30_000) {
    throw new Error('The independent phone registration evidence is not current.');
  }
  return {
    ...result,
    registered: result.registered === true && result.contactCount > 0,
    connectionState:
      result.registered === true &&
      result.reachableContactCount > 0 &&
      result.connectionState === 'connected'
        ? 'connected'
        : 'disconnected',
    // The provisioner reports the lease expiry for a device it still
    // holds and null once the lease has expired and the record was
    // removed. Only the second state is unrecoverable by heartbeat.
    provisioned: typeof result.expiresAt === 'string' && result.expiresAt.length > 0,
  };
}

export async function revokeAsteriskDevice(identity: DeviceIdentity) {
  await controlRequest('/revoke', identity);
}
