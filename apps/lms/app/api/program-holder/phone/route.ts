// pre-auth-registry: exempt - phoneActorResponse wraps requireCommunicationActor; all queries are scoped to its verified profile.
import { NextResponse } from 'next/server';
import { phoneActorResponse } from '@/lib/phone/actor-response';
import { asteriskDeviceStatus, asteriskDeviceId } from '@/lib/phone/asterisk';
import { hydrateProcessEnv } from '@/lib/secrets';
import { ADMIN_FORWARDING_NUMBER, adminForwardingAllowed } from '@/lib/phone/forwarding-policy';
import {
  DEFAULT_AVAILABILITY_SCHEDULE,
  type AvailabilitySchedule,
  type AvailabilitySource,
  type RingMode,
} from '@/lib/phone/availability';

export const dynamic = 'force-dynamic';

const RING_MODES = new Set<RingMode>(['ring', 'vibrate', 'silent', 'do_not_disturb', 'offline']);
const AVAILABILITY_SOURCES = new Set<AvailabilitySource>(['manual', 'schedule']);
const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEVICE_ID = /^[A-Za-z0-9_-]{16,100}$/;

async function phoneContext(
  ctx: NonNullable<Awaited<ReturnType<typeof phoneActorResponse>>['actor']>,
) {
  const { data: extension, error: extensionError } = await ctx.db
    .from('communication_extensions')
    .select('*,communication_workspaces!inner(id,phone_system_id)')
    .eq('profile_id', ctx.user.id)
    .eq('enabled', true)
    .maybeSingle();
  if (extensionError) return { extension: null, system: null, phoneNumber: '', unavailable: true };
  const systemId = extension?.communication_workspaces?.phone_system_id;
  const [{ data: system, error: systemError }, { data: primaryNumber, error: numberError }] = systemId
    ? await Promise.all([
        ctx.db
          .from('phone_systems')
          .select('id,name,timezone,status,tenant_id,admin_extension')
          .eq('id', systemId)
          .maybeSingle(),
        ctx.db
          .from('phone_numbers')
          .select('e164')
          .eq('phone_system_id', systemId)
          .eq('status', 'active')
          .eq('is_primary', true)
          .maybeSingle(),
      ])
    : [{ data: null, error: null }, { data: null, error: null }];
  return {
    ctx,
    extension,
    system,
    phoneNumber: primaryNumber?.e164 || '',
    unavailable: Boolean(systemError || numberError),
  };
}

function phoneConfigurationUnavailable() {
  return NextResponse.json(
    { error: 'Phone configuration is temporarily unavailable. Please retry.' },
    { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
  );
}

function safeSchedule(value: unknown): AvailabilitySchedule | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const schedule: AvailabilitySchedule = {};
  for (const day of DAY_KEYS) {
    const window = (value as Record<string, unknown>)[day];
    if (window == null) continue;
    if (
      !Array.isArray(window) ||
      window.length !== 2 ||
      !TIME.test(String(window[0])) ||
      !TIME.test(String(window[1])) ||
      String(window[0]) >= String(window[1])
    ) {
      return null;
    }
    schedule[day] = [String(window[0]), String(window[1])];
  }
  return schedule;
}

export async function GET() {
  const { actor: ctx, response: actorError } = await phoneActorResponse();
  if (actorError) return actorError;
  const { extension, system, phoneNumber, unavailable } = await phoneContext(ctx);
  if (unavailable) return phoneConfigurationUnavailable();
  if (!extension || !system || !phoneNumber) {
    return NextResponse.json(
      { error: 'An administrator has not assigned a phone extension to this account.' },
      { status: 404 },
    );
  }
  const [
    { data: inbox, error: inboxError },
    { data: voicemails, error: voicemailError },
    { data: notificationPreferences, error: preferencesError },
    { count: liveDevices },
  ] = await Promise.all([
    ctx.db
      .from('phone_callback_tasks')
      .select(
        'id,call_id,source,caller_name,callback_number,reason,program_or_department,urgency,preferred_callback_time,transcript,summary,status,read_at,created_at,recording_url',
      )
      .eq('assigned_profile_id', ctx.user.id)
      .order('created_at', { ascending: false })
      .limit(100),
    ctx.db
      .from('voicemails')
      .select(
        'id,call_id,phone_number,duration_seconds,is_read,status,transcription,summary,created_at,recording_url',
      )
      .eq('assigned_profile_id', ctx.user.id)
      .order('created_at', { ascending: false })
      .limit(100),
    ctx.db
      .from('notification_preferences')
      .select('email_missed_calls,sms_missed_calls,sms_phone')
      .eq('user_id', ctx.user.id)
      .maybeSingle(),
    ctx.db
      .from('phone_webrtc_devices')
      .select('id', { count: 'exact', head: true })
      .eq('extension_id', extension.id)
      .eq('status', 'active')
      .eq('provider', 'asterisk')
      .eq('connection_state', 'connected')
      .gte('last_seen_at', new Date(Date.now() - 120_000).toISOString()),
  ]);
  // The phone itself must remain usable if callback history or notification
  // preferences are temporarily unavailable. Those are secondary features.
  const warnings: string[] = [];
  if (inboxError) {
    console.error('[program-holder/phone] callback inbox query failed');
    warnings.push('Callback history is temporarily unavailable.');
  }
  if (voicemailError) {
    console.error('[program-holder/phone] voicemail inbox query failed');
    warnings.push('Voicemail history is temporarily unavailable.');
  }
  if (preferencesError) {
    console.error('[program-holder/phone] notification preferences query failed');
    warnings.push('Notification preferences are temporarily unavailable.');
  }
  return NextResponse.json({
    readOnly: ctx.previewing,
    warnings,
    phoneNumber,
    system: {
      name: system.name,
      timezone: system.timezone,
      status: system.status,
      adminExtension: system.admin_extension ?? null,
    },
    notifications: {
      emailMissedCalls: notificationPreferences?.email_missed_calls !== false,
      smsMissedCalls: notificationPreferences?.sms_missed_calls === true,
      smsPhone: notificationPreferences?.sms_phone || '',
    },
    extension: {
      id: extension.id,
      extension: extension.extension,
      displayName: extension.display_name,
      department: extension.department,
      ringMode: extension.ring_mode,
      availabilitySource: extension.availability_source,
      schedule: extension.availability_schedule || DEFAULT_AVAILABILITY_SCHEDULE,
      ringSeconds: extension.ring_seconds,
      voicemailGreeting: extension.voicemail_greeting || '',
      externalFallbackAllowed: adminForwardingAllowed(system, extension, ctx.roles),
      externalFallbackEnabled: adminForwardingAllowed(system, extension, ctx.roles) && extension.admin_external_fallback === true,
      externalFallbackNumber: adminForwardingAllowed(system, extension, ctx.roles) ? ADMIN_FORWARDING_NUMBER : '',
      presenceStatus: (liveDevices ?? 0) > 0 ? extension.presence_status : 'offline',
      provider: 'asterisk',
    },
    voicemail: {
      unreadCount: (voicemails || []).filter((item: any) => !item.is_read).length,
      items: (voicemails || []).map((item: any) => ({
        ...item,
        hasRecording: Boolean(item.recording_url),
        recording_url: undefined,
        recordingUrl: item.recording_url
          ? `/api/program-holder/phone/voicemail/${item.id}/recording`
          : null,
      })),
    },
    inbox: (inbox || []).map((item: any) => ({
      ...item,
      transcript:
        item.transcript ||
        (voicemails || []).find((v: any) => v.call_id === item.call_id)?.transcription ||
        null,
      hasRecording: Boolean(item.recording_url),
      recording_url: undefined,
      recordingUrl: item.recording_url
        ? `/api/program-holder/phone/inbox/${item.id}/recording`
        : null,
    })),
    voicemails: (voicemails || []).map((item: any) => ({
      ...item,
      hasRecording: Boolean(item.recording_url),
      recording_url: undefined,
      recordingUrl: item.recording_url
        ? `/api/program-holder/phone/voicemails/${item.id}/recording`
        : null,
    })),
  });
}

export async function PATCH(request: Request) {
  const { actor: ctx, response: actorError } = await phoneActorResponse();
  if (actorError) return actorError;
  const { extension, system, unavailable } = await phoneContext(ctx);
  if (unavailable) return phoneConfigurationUnavailable();
  if (ctx.previewing) {
    return NextResponse.json(
      {
        error:
          'Administrator portal previews are read-only. Sign in as the Program Holder to change phone settings.',
      },
      { status: 403 },
    );
  }
  const phoneSettingsRoles = [
    'super_admin',
    'admin',
    'org_admin',
    'staff',
    'instructor',
    'case_manager',
    'counselor',
    'advisor',
    'program_holder',
    'programholder',
    'site_coordinator',
    'host_shop',
    'host_shop_admin',
    'hostshop',
    'partner',
    'employer',
  ];
  if (!ctx.roles.some((role) => phoneSettingsRoles.includes(role))) {
    return NextResponse.json(
      { error: 'An assigned communications account is required.' },
      { status: 403 },
    );
  }
  if (!extension) {
    return NextResponse.json({ error: 'No phone extension is assigned.' }, { status: 404 });
  }
  const body = await request.json().catch(() => ({}));
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  const provider = 'asterisk';
  if (body.action === 'heartbeat') {
    const requestedDeviceId = String(body.deviceId || '');
    const deviceId =
      provider === 'asterisk' ? asteriskDeviceId(requestedDeviceId) : requestedDeviceId;
    if (!DEVICE_ID.test(requestedDeviceId)) {
      return NextResponse.json(
        { error: 'A valid PWA device identifier is required.' },
        { status: 400 },
      );
    }
    const { data: registeredDevice, error: deviceError } = await ctx.db
      .from('phone_webrtc_devices')
      .select('id')
      .eq('profile_id', ctx.user.id)
      .eq('extension_id', extension.id)
      .eq('device_id', deviceId)
      .eq('provider', provider)
      .eq('status', 'active')
      .maybeSingle();
    if (deviceError || !registeredDevice) {
      return NextResponse.json(
        { error: 'Connect this PWA phone before reporting availability.' },
        { status: 409 },
      );
    }
    let verifiedAt = new Date().toISOString();
    if (provider === 'asterisk') {
      try {
        await hydrateProcessEnv();
        const evidence = await asteriskDeviceStatus({
          profileId: ctx.user.id,
          extensionId: extension.id,
          deviceId,
        });
        if (!evidence.registered || evidence.connectionState !== 'connected') {
          const { error: statusError } = await ctx.db
            .from('phone_webrtc_devices')
            .update({
              registration_state: evidence.registered ? 'registered' : 'unregistered',
              connection_state: 'disconnected',
              registration_verified_at: evidence.observedAt,
              updated_at: new Date().toISOString(),
            })
            .eq('id', registeredDevice.id);
          return NextResponse.json(
            {
              error: statusError
                ? 'Registration evidence could not be saved.'
                : 'The SIP registration is not currently reachable.',
              // When the provisioner no longer holds this device at all
              // (its lease expired and the record was removed), no
              // heartbeat can ever succeed again. Say so distinctly so
              // the client stops heartbeating a dead device and does a
              // full re-provision/connect cycle instead.
              ...(!statusError && evidence.provisioned === false
                ? { code: 'device_not_provisioned' }
                : {}),
            },
            { status: statusError ? 500 : 409 },
          );
        }
        verifiedAt = evidence.observedAt;
      } catch {
        // The provisioner could not be reached, so it produced no evidence
        // about this device. The heartbeat itself proves the PWA is alive:
        // record the sighting and preserve the last verified registration
        // state instead of erasing it. Presence derivation ages a device
        // out on its own if heartbeats actually stop arriving, and the
        // next successful verification restores the confirmed state.
        const seenAt = new Date().toISOString();
        const { error: seenError } = await ctx.db
          .from('phone_webrtc_devices')
          .update({ last_seen_at: seenAt, updated_at: seenAt })
          .eq('id', registeredDevice.id);
        return NextResponse.json(
          {
            error: seenError
              ? 'Registration evidence could not be saved.'
              : 'Asterisk registration could not be verified. Your check-in was recorded; please retry.',
          },
          { status: seenError ? 500 : 503 },
        );
      }
    }
    patch.last_presence_at = verifiedAt;
    patch.presence_status = ['do_not_disturb', 'offline'].includes(extension.ring_mode)
      ? extension.ring_mode
      : body.inCall === true
        ? 'busy'
        : 'available';
    const { error: heartbeatError } = await ctx.db
      .from('phone_webrtc_devices')
      .update({
        last_seen_at: verifiedAt,
        registration_state: 'registered',
        connection_state: 'connected',
        registration_verified_at: verifiedAt,
        updated_at: new Date().toISOString(),
      })
      .eq('profile_id', ctx.user.id)
      .eq('device_id', deviceId)
      .eq('provider', provider)
      .eq('status', 'active');
    if (heartbeatError)
      return NextResponse.json(
        { error: 'The device heartbeat could not be saved.' },
        { status: 500 },
      );
  } else if (body.action === 'disconnect') {
    const requestedDeviceId = String(body.deviceId || '');
    const deviceId =
      provider === 'asterisk' ? asteriskDeviceId(requestedDeviceId) : requestedDeviceId;
    if (!DEVICE_ID.test(requestedDeviceId)) {
      return NextResponse.json(
        { error: 'A valid PWA device identifier is required.' },
        { status: 400 },
      );
    }
    const { error: disconnectError } = await ctx.db
      .from('phone_webrtc_devices')
      .update({
        registration_state: 'unregistered',
        connection_state: 'disconnected',
        registration_verified_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('profile_id', ctx.user.id)
      .eq('device_id', deviceId)
      .eq('provider', provider)
      .eq('status', 'active');
    if (disconnectError)
      return NextResponse.json(
        { error: 'The device disconnection could not be saved.' },
        { status: 500 },
      );
    const { count: otherOnlineDevices } = await ctx.db
      .from('phone_webrtc_devices')
      .select('id', { count: 'exact', head: true })
      .eq('profile_id', ctx.user.id)
      .eq('status', 'active')
      .eq('provider', provider)
      .eq('connection_state', 'connected')
      .gte('last_seen_at', new Date(Date.now() - 120_000).toISOString());
    patch.presence_status = (otherOnlineDevices ?? 0) > 0 ? 'available' : 'offline';
    patch.last_presence_at = new Date().toISOString();
  } else if (body.action === 'ring_mode') {
    const ringMode = String(body.ringMode || '') as RingMode;
    if (!['ring', 'vibrate', 'silent'].includes(ringMode))
      return NextResponse.json({ error: 'Choose ring, vibrate, or silent.' }, { status: 400 });
    // Quick alert controls change only ringing. Preserve schedules, forwarding,
    // voicemail, notifications and verified connection presence.
    patch.ring_mode = ringMode;
  } else {
    const ringMode = String(body.ringMode || '') as RingMode;
    const availabilitySource = String(body.availabilitySource || '') as AvailabilitySource;
    const schedule = safeSchedule(body.schedule);
    const ringSeconds = Number(body.ringSeconds);
    const voicemailGreeting = String(body.voicemailGreeting || '').trim();
    if (
      Object.prototype.hasOwnProperty.call(body, 'forwardingChanged') &&
      typeof body.forwardingChanged !== 'boolean'
    ) {
      return NextResponse.json(
        { error: 'Forwarding settings are invalid. Refresh the phone page and try again.' },
        { status: 400 },
      );
    }
    const forwardingRequested = body.forwardingChanged === true;
    // Require explicit edit intent: older forms always send the GET projection,
    // including masked false/empty fields. Saving unrelated preferences from
    // such a cached form must never clear the owner's existing forwarding route.
    if (forwardingRequested) {
      if (!adminForwardingAllowed(system, extension, ctx.roles)) {
        return NextResponse.json(
          { error: 'Only the configured administrator can change cell-phone forwarding.' },
          { status: 403 },
        );
      }
      if (typeof body.externalFallbackEnabled !== 'boolean') {
        return NextResponse.json(
          { error: 'Choose whether administrator forwarding is enabled.' },
          { status: 400 },
        );
      }
      const externalDigits = String(body.externalFallbackNumber || '').replace(/\D/g, '');
      const externalFallbackNumber =
        externalDigits.length === 10
          ? `+1${externalDigits}`
          : externalDigits.length === 11 && externalDigits.startsWith('1')
            ? `+${externalDigits}`
            : '';
      if (body.externalFallbackEnabled && externalFallbackNumber !== ADMIN_FORWARDING_NUMBER) {
        return NextResponse.json(
          { error: 'Only the approved administrator forwarding destination is allowed.' },
          { status: 400 },
        );
      }
      patch.admin_external_fallback = body.externalFallbackEnabled;
      patch.external_fallback_number = body.externalFallbackEnabled ? externalFallbackNumber : null;
    }
    if (!RING_MODES.has(ringMode) || !AVAILABILITY_SOURCES.has(availabilitySource)) {
      return NextResponse.json(
        { error: 'Choose a valid phone and availability mode.' },
        { status: 400 },
      );
    }
    if (!schedule || !Number.isInteger(ringSeconds) || ringSeconds < 5 || ringSeconds > 60) {
      return NextResponse.json({ error: 'Schedule or ring duration is invalid.' }, { status: 400 });
    }
    if (voicemailGreeting.length > 600) {
      return NextResponse.json(
        { error: 'Voicemail greeting must be 600 characters or less.' },
        { status: 400 },
      );
    }
    Object.assign(patch, {
      ring_mode: ringMode,
      availability_source: availabilitySource,
      availability_schedule: schedule,
      ring_seconds: ringSeconds,
      voicemail_greeting: voicemailGreeting || null,
      presence_status: ['do_not_disturb', 'offline'].includes(ringMode) ? ringMode : 'offline',
      last_presence_at: new Date().toISOString(),
    });
    if (typeof body.emailMissedCalls === 'boolean' || typeof body.smsMissedCalls === 'boolean') {
      const { error: preferenceError } = await ctx.db.from('notification_preferences').upsert(
        {
          user_id: ctx.user.id,
          ...(typeof body.emailMissedCalls === 'boolean'
            ? { email_missed_calls: body.emailMissedCalls }
            : {}),
          ...(typeof body.smsMissedCalls === 'boolean'
            ? { sms_missed_calls: body.smsMissedCalls }
            : {}),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      );
      if (preferenceError) {
        return NextResponse.json(
          { error: 'Missed-call email preference could not be saved.' },
          { status: 500 },
        );
      }
    }
  }
  const { error } = await ctx.db
    .from('communication_extensions')
    .update(patch)
    .eq('id', extension.id)
    .eq('profile_id', ctx.user.id);
  if (error)
    return NextResponse.json({ error: 'Phone settings could not be saved.' }, { status: 500 });
  return NextResponse.json({
    ok: true,
    // A forwarding change is a database save only until the PBX
    // configuration run applies it and reads the live route back; the
    // readiness forwarding check reports that verified state.
    ...('admin_external_fallback' in patch
      ? { forwardingActivation: 'pending_pbx_verification' }
      : {}),
  });
}
