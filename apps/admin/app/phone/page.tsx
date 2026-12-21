import { DashboardVideoCalls } from '@/components/communications/DashboardVideoCalls';
import { DestinationControls } from './DestinationControls';
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Bot,
  Mail,
  MessageSquareText,
  Phone,
  PhoneForwarded,
  Radio,
  Video,
  Voicemail,
  Workflow,
} from 'lucide-react';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  formatUsPhone,
  parseBusinessHours,
  PHONE_EXTENSION_PATTERN,
  phoneProfileLabel,
} from '@/lib/phone/config';
import { findPhoneWorkspace, phoneWorkspaceTenant } from '@/lib/phone/workspace';
import { scopePhoneProfileQuery, phoneNumberProfileChoices } from '@/lib/phone/profile-scope';
import { PHONE_MANAGER_ROLES } from '@/lib/phone/access';
import { hydrateProcessEnv } from '@/lib/secrets';
import { probePhoneReadiness } from '@/lib/phone/readiness-probe';
import { DEFAULT_SMS_AUTO_REPLY_MESSAGE } from '@/lib/phone/sms-auto-reply';
import {
  DEFAULT_VOICEMAIL_GREETING,
  VOICEMAIL_GREETING_BUCKET,
  extensionVoicemailGreetingSlot,
  systemVoicemailGreetingSlot,
} from '@/lib/phone/voicemail-greeting';
import { derivePhoneDevicePresence } from '@/lib/phone/availability';
import { evaluateForwardingGateStatus } from '@/lib/phone/forwarding-gate-status';
import { ADMIN_FORWARDING_NUMBER } from '@/lib/phone/forwarding-policy';
import { meetingReadinessStatus, summarizePhoneReadiness } from '@/lib/phone/readiness';
import {
  CapabilityGuide,
  NewSystemNotice,
  PhoneSetupForms,
  type ExtensionGreetingOption,
  type PhoneSettings,
} from './PhoneSetupForms';
import {
  dismissCommunicationsAnnouncement,
  removeExternalNumber,
  removeMenuOption,
  toggleExtension,
  assignPhoneNumber,
  saveProgramHolderExtension,
} from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Communications Hub' };

export default async function PhonePage() {
  const auth = await requireRole(PHONE_MANAGER_ROLES);
  const db = await requireAdminClient();
  await hydrateProcessEnv();
  const tenantId = auth.profile.tenant_id ?? auth.profile.organization_id ?? null;
  const platformAdmin = auth.effectiveRoles.some(
    (role) => role === 'admin' || role === 'super_admin',
  );
  if (!tenantId && !platformAdmin) throw new Error('Your account is not attached to an organization.');
  let systemQuery = db.from('phone_systems').select('*').limit(1);
  systemQuery = tenantId
    ? systemQuery.eq('tenant_id', tenantId)
    : systemQuery.is('tenant_id', null);
  const { data: tenantSystem } = await systemQuery.maybeSingle();
  const { data: platformSystem } =
    !tenantSystem && platformAdmin && tenantId
      ? await db.from('phone_systems').select('*').is('tenant_id', null).limit(1).maybeSingle()
      : { data: null };
  const system = tenantSystem ?? platformSystem;
  const systemId = system?.id as string | undefined;
  const existingWorkspace = systemId
    ? await findPhoneWorkspace(db, tenantId, platformAdmin, systemId)
    : null;
  const profileTenantId = phoneWorkspaceTenant(existingWorkspace, tenantId);

  const [
    numbersResult,
    destinationsResult,
    menuResult,
    callsResult,
    voicemailResult,
    workspaceResult,
    programHoldersResult,
    numberHoldersResult,
    extensionsResult,
    devicesResult,
  ] = systemId
    ? await Promise.all([
        db.from('phone_numbers').select('*').eq('phone_system_id', systemId).order('created_at'),
        db
          .from('phone_destinations')
          .select('*')
          .eq('phone_system_id', systemId)
          .order('priority')
          .order('created_at'),
        db
          .from('phone_menu_options')
          .select('*, destination:phone_destinations(name)')
          .eq('phone_system_id', systemId)
          .order('position'),
        db
          .from('phone_calls')
          .select('*', { count: 'exact', head: true })
          .eq('phone_system_id', systemId),
        db
          .from('voicemails')
          .select('*', { count: 'exact', head: true })
          .eq('phone_system_id', systemId)
          .eq('is_read', false),
        Promise.resolve({ data: existingWorkspace }),
        scopePhoneProfileQuery(
          db.from('profiles').select('id,full_name,email,role,program_holder_id'),
          profileTenantId,
        ).in('role', ['admin', 'super_admin', 'staff', 'program_holder', 'programholder'])
          .order('full_name'),
        scopePhoneProfileQuery(
          db.from('profiles').select('id,full_name,email,role'),
          system.tenant_id ?? null,
        ).in('role', ['admin', 'super_admin', 'staff', 'program_holder', 'programholder', 'site_coordinator'])
          .order('full_name'),
        db
          .from('communication_extensions')
          .select(
            'id,profile_id,extension,display_name,department,enabled,admin_external_fallback,external_fallback_number,ring_mode,workspace:communication_workspaces!inner(phone_system_id)',
          )
          .eq('workspace.phone_system_id', systemId)
          .order('extension'),
        db
          .from('phone_webrtc_devices')
          .select('registration_state, connection_state, last_seen_at')
          .eq('status', 'active')
          .limit(500),
      ])
    : ([
        { data: [] },
        { data: [] },
        { data: [] },
        { count: 0 },
        { count: 0 },
        { data: null },
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
      ] as any);

  // Retired carrier inventory must not appear as a current dashboard number.
  const numbers = (numbersResult.data ?? []).filter(
    (number: any) => number.status === 'active' || number.source === 'external_forwarding',
  );
  const destinations = destinationsResult.data ?? [];
  const menuOptions = menuResult.data ?? [];
  const programHolders = (programHoldersResult.data ?? []).filter(
    (profile: any) => !String(profile.email || '').endsWith('@qa.invalid'),
  );
  const numberHolders = (numberHoldersResult.data ?? []).filter(
    (profile: any) => !String(profile.email || '').endsWith('@qa.invalid'),
  );
  const extensions = extensionsResult.data ?? [];
  // Stored device state is never trusted on its own: a handset that vanished
  // without disconnecting leaves 'registered' rows behind. Presence is
  // derived from last_seen_at freshness.
  const liveDeviceCount = (devicesResult.data ?? []).filter(
    (device: any) => derivePhoneDevicePresence(device).live,
  ).length;
  const directoryEntries = extensions.filter((entry: any) => entry.enabled);
  const settings: PhoneSettings = {
    greeting:
      system?.greeting ??
      'Thank you for calling Elevate for Humanity. This is PARIS. How may I help you today?',
    afterHours:
      system?.after_hours_message ??
      'Our office is currently closed. Please leave a message and we will return your call.',
    routingMode: system?.routing_mode === 'ai_receptionist' ? 'ai_receptionist' : 'menu',
    timezone: system?.timezone ?? 'America/Indiana/Indianapolis',
    businessHours: parseBusinessHours(
      system?.business_hours ?? {
        mon: ['09:00', '17:00'],
        tue: ['09:00', '17:00'],
        wed: ['09:00', '17:00'],
        thu: ['09:00', '17:00'],
        fri: ['09:00', '17:00'],
      },
    ),
    voicemailEnabled: system?.voicemail_enabled ?? true,
    voicemailTranscriptionEnabled: system?.voicemail_transcription_enabled ?? true,
    callRecordingEnabled: system?.call_recording_enabled ?? false,
    recordingDisclosure: system?.recording_disclosure ?? '',
    maxQueueSeconds: system?.max_queue_seconds ?? 90,
    aiEnabled: system?.ai_enabled ?? false,
    aiName: system?.ai_name ?? 'PARIS',
    aiVoice: system?.ai_voice ?? 'natural',
    aiLanguage: system?.ai_language ?? 'en-US',
    aiInstructions:
      system?.ai_instructions ??
      'Identify yourself as PARIS with Elevate for Humanity. Answer ordinary caller questions first using verified Elevate website and platform knowledge. Use the live enabled extension directory when the caller asks for a person or department or needs a human. Name the staff member and extension before offering the transfer. Never identify an individual staff member as the administrator unless their live role says so. Never guess unverified program, funding, enrollment, licensing, payment, or compliance information; offer a human transfer when uncertain.',
    aiAllowInterruptions: system?.ai_allow_interruptions ?? true,
    aiHumanHandoffEnabled: system?.ai_human_handoff_enabled ?? true,
    smsAutoReplyEnabled: system?.sms_auto_reply_enabled ?? false,
    smsAutoReplyMessage: system?.sms_auto_reply_message ?? DEFAULT_SMS_AUTO_REPLY_MESSAGE,
    voicemailGreetingText:
      systemVoicemailGreetingSlot(system).text || DEFAULT_VOICEMAIL_GREETING,
    voicemailGreetingMode: systemVoicemailGreetingSlot(system).mode,
    voicemailGreetingRecordingPath: systemVoicemailGreetingSlot(system).recordingPath,
    voicemailGreetingRecordingUrl: null,
  };
  // Signed preview links for greetings already recorded in the dashboard,
  // so the saved recording can be played back (and re-recorded) in place.
  const greetingRecordingUrl = async (recordingPath: string): Promise<string | null> => {
    if (!recordingPath) return null;
    const { data } = await db.storage
      .from(VOICEMAIL_GREETING_BUCKET)
      .createSignedUrl(recordingPath, 3600);
    return data?.signedUrl ?? null;
  };
  settings.voicemailGreetingRecordingUrl = await greetingRecordingUrl(
    settings.voicemailGreetingRecordingPath,
  );
  // The greeting columns arrive with the voicemail_greeting_config
  // migration; until then this lookup fails and every greeting simply
  // reads as unset — a settings column must never break the directory.
  const greetingById = new Map<string, any>();
  if (extensions.length) {
    const { data: greetingRows } = await db
      .from('communication_extensions')
      .select(
        'id,voicemail_greeting,voicemail_greeting_mode,voicemail_greeting_recording_path',
      )
      .in(
        'id',
        extensions.map((entry: any) => entry.id),
      );
    for (const row of greetingRows ?? []) greetingById.set(row.id, row);
  }
  const extensionGreetings: ExtensionGreetingOption[] = await Promise.all(
    extensions.map(async (entry: any) => {
      const slot = extensionVoicemailGreetingSlot(greetingById.get(entry.id));
      return {
        id: entry.id,
        extension: entry.extension,
        name: entry.display_name || entry.department || `Extension ${entry.extension}`,
        enabled: entry.enabled !== false,
        text: slot.text,
        mode: slot.mode,
        recordingPath: slot.recordingPath,
        recordingUrl: await greetingRecordingUrl(slot.recordingPath),
      };
    }),
  );

  const cards = [
    ['Business numbers', numbers.length, Phone],
    ['PWA routes', destinations.length, PhoneForwarded],
    ['Calls', callsResult.count ?? 0, Workflow],
    ['New voicemail', voicemailResult.count ?? 0, Voicemail],
  ] as const;
  // Saved configuration is distinct from unobserved live carrier acceptance.
  const primaryNumber = numbers.find(
    (number: any) =>
      number.source === 'provider' && number.status === 'active' && number.is_primary,
  );
  const routingReady =
    system?.routing_mode === 'ai_receptionist'
      ? Boolean(system?.ai_enabled)
      : menuOptions.some((option: any) => option.enabled && option.destination_id);
  // Live readiness is probed server-side on load (issue #2166): Twilio
  // account + primary voice number, PBX config + PBX-verified SIP
  // registrations. A failed or slow probe never blocks the page — it
  // renders as unverified, never as ready. This must run before
  // `setupSteps` below, which reads `liveReadiness` (declaring it after
  // use was a TDZ error: TS2448, and a runtime ReferenceError).
  let liveReadiness: Awaited<ReturnType<typeof probePhoneReadiness>> | null = null;
  try {
    liveReadiness = await Promise.race([
      probePhoneReadiness(db),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 12_000)),
    ]);
  } catch {
    liveReadiness = null;
  }
  const meetingStatus = meetingReadinessStatus(liveReadiness);
  const setupSteps = [
    {
      label: 'Assign PWA extensions',
      complete: destinations.some((item: any) => item.enabled),
    },
    { label: 'Choose call routing', complete: routingReady },
    {
      label: 'Create extensions',
      complete: extensions.some((item: any) => item.enabled),
    },
    {
      label: 'Connect one PWA phone',
      complete: liveDeviceCount > 0,
    },
    {
      label: 'Call history recorded',
      complete: (callsResult.count ?? 0) > 0,
    },
    {
      label: 'Live carrier verified',
      complete: liveReadiness?.ready === true,
    },
  ];
  const phoneConfigured =
    Boolean(primaryNumber) && routingReady && extensions.some((entry: any) => entry.enabled);
  const { data: onboarding } = workspaceResult.data?.id
    ? await db
        .from('communication_onboarding_progress')
        .select('announcement_seen_at')
        .eq('workspace_id', workspaceResult.data.id)
        .eq('user_id', auth.profile.id)
        .maybeSingle()
    : { data: null };
  // Cell-forwarding gate state (read-only surfacing — this changes no
  // enforcement). The gate is fail-closed at three layers (UI/API policy,
  // DB trigger, PBX configure script), and a blocked gate used to look
  // identical to a working one. Evaluate it from the rows already loaded
  // above so the page names the failing condition instead.
  const adminExtensionRow = system?.admin_extension
    ? extensions.find((entry: any) => entry.extension === system.admin_extension)
    : undefined;
  const forwardingGate = evaluateForwardingGateStatus({
    system: system
      ? {
          tenant_id: system.tenant_id ?? null,
          admin_extension: system.admin_extension ?? null,
          status: system.status ?? null,
        }
      : null,
    adminExtension: adminExtensionRow ?? null,
    roles: auth.effectiveRoles,
  });
  // Live PBX verification for the same forwarding route, when the
  // readiness probe ran: a saved "on" is only proven once the configure
  // run reads the live dialplan back.
  const forwardingProbe = liveReadiness?.checks.find((check) => check.id === 'forwarding');

  return (
    <main className="space-y-6 bg-slate-50 p-4 sm:p-6">
      <DashboardVideoCalls dialPad />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-widest text-orange-600">
            Calls · Meetings · Team communications
          </p>
          <h1 className="mt-1 text-3xl font-black text-slate-950">Elevate Communications Hub</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Manage business numbers, PWA extensions, call routing, AI reception, video meetings,
            screen sharing, and communication history.
          </p>
        </div>
        <div className="grid w-full grid-cols-1 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <Link
            href="/phone/email"
            className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-black text-white"
          >
            Email
          </Link>
          <Link
            href="/phone/meetings"
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-700 px-4 py-2.5 text-sm font-black text-white"
          >
            <Video className="h-4 w-4" />
            Meetings
          </Link>
          <Link
            href="/phone/inbox"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-black text-slate-800"
          >
            Inbox
          </Link>
        </div>
      </div>
      <section className="grid gap-3 sm:grid-cols-3">
        <Link
          href="/phone/inbox"
          className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <MessageSquareText className="h-5 w-5 text-indigo-700" />
          <p className="mt-2 font-black text-slate-950">Phone inbox & texts</p>
          <p className="mt-1 text-sm text-slate-600">
            Missed calls, voicemail, callback interviews, SMS conversations, and call notes.
          </p>
        </Link>
        <Link
          href="/phone/email"
          className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <Mail className="h-5 w-5 text-orange-600" />
          <p className="mt-2 font-black text-slate-950">Email</p>
          <p className="mt-1 text-sm text-slate-600">
            Read, reply, compose, and manage Elevate office email from the Communications Hub.
          </p>
        </Link>
        <Link
          href="/phone/meetings"
          className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <Video className="h-5 w-5 text-cyan-700" />
          <p className="mt-2 font-black text-slate-950">Meetings</p>
          <p className="mt-1 text-sm text-slate-600">
            Video meetings, microphone, chat, and screen sharing.
          </p>
        </Link>
      </section>
      {!onboarding?.announcement_seen_at ? (
        <NewSystemNotice dismissAction={dismissCommunicationsAnnouncement} steps={setupSteps} />
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(([label, value, Icon]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <Icon className="h-5 w-5 text-orange-600" />
            <p className="mt-3 text-2xl font-black">{value}</p>
            <p className="text-sm font-semibold text-slate-600">{label}</p>
          </div>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div
          className={`rounded-xl border p-4 text-sm ${liveReadiness?.ready ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-amber-200 bg-amber-50 text-amber-950'}`}
        >
          <div className="flex items-center gap-2 font-black">
            <Radio className="h-4 w-4" />
            Phone configuration: {phoneConfigured ? 'Saved' : 'Setup incomplete'}
          </div>
          <p className="mt-1">{summarizePhoneReadiness(liveReadiness)}</p>
          {!liveReadiness?.ready ? (
            <p className="mt-1">Open the dial pad to check your connection.</p>
          ) : null}
          {liveReadiness ? (
            <ul className="mt-2 space-y-1">
              {liveReadiness.checks.map((check) => (
                <li key={check.id}>
                  <b>{check.label}:</b> {check.detail}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div
          className={`rounded-xl border p-4 text-sm ${meetingStatus.verified ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-blue-200 bg-blue-50 text-blue-950'}`}
        >
          <div className="flex items-center gap-2 font-black">
            <Video className="h-4 w-4" />
            Meeting service: {meetingStatus.label}
          </div>
          <p className="mt-1">
            {meetingStatus.detail}
          </p>
        </div>
      </div>
      <section
        aria-label="Cell forwarding"
        className={`rounded-xl border p-4 text-sm ${forwardingGate.state === 'on' ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : forwardingGate.state === 'blocked' ? 'border-rose-200 bg-rose-50 text-rose-950' : forwardingGate.state === 'off' ? 'border-amber-200 bg-amber-50 text-amber-950' : 'border-slate-200 bg-slate-50 text-slate-950'}`}
      >
        <div className="flex items-center gap-2 font-black">
          <PhoneForwarded className="h-4 w-4" />
          Cell forwarding: {forwardingGate.summary}
        </div>
        <p className="mt-1">
          When forwarding is on, a caller who reaches the operator is offered the cell phone
          after the PWA stops ringing. When it is off or blocked, calls go to voicemail instead.
        </p>
        {forwardingGate.reasons.length ? (
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {forwardingGate.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : null}
        <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2">
          <div className="flex gap-2">
            <dt className="font-bold">Admin extension:</dt>
            <dd>{forwardingGate.values.adminExtension ?? 'Not set'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="font-bold">Forwarding switch:</dt>
            <dd>
              {forwardingGate.values.forwardingEnabled === true
                ? 'On'
                : forwardingGate.values.forwardingEnabled === false
                  ? 'Off'
                  : 'Not set'}
            </dd>
          </div>
          <div className="flex gap-2">
            <dt className="font-bold">Forwarding number:</dt>
            <dd>
              {forwardingGate.values.forwardingNumber
                ? formatUsPhone(forwardingGate.values.forwardingNumber)
                : 'Not set'}
              {forwardingGate.values.forwardingNumber &&
              forwardingGate.values.forwardingNumber !== ADMIN_FORWARDING_NUMBER ? (
                <span> (approved number is {formatUsPhone(ADMIN_FORWARDING_NUMBER)})</span>
              ) : null}
            </dd>
          </div>
          <div className="flex gap-2">
            <dt className="font-bold">Ring mode:</dt>
            <dd>{forwardingGate.values.ringMode ?? 'Not set'}</dd>
          </div>
        </dl>
        {forwardingProbe ? (
          <p className="mt-2">
            <b>Live PBX check:</b> {forwardingProbe.detail}
          </p>
        ) : null}
      </section>
      <Link
        href="/phone/dial-pad"
        className="inline-flex min-h-12 items-center rounded-xl bg-blue-700 px-5 font-black text-white"
      >
        Open my phone and dial pad
      </Link>
      <CapabilityGuide />
      <PhoneSetupForms
        settings={settings}
        applyState={{
          status: system?.apply_status ?? 'never_applied',
          appliedAt: system?.applied_at ?? null,
          appliedRevision: system?.applied_revision ?? null,
          error: system?.apply_error ?? null,
        }}
        extensionGreetings={extensionGreetings}
        destinations={destinations.map((item: any) => ({
          id: item.id,
          name: item.name,
          destination:
            item.destination_type === 'webrtc'
              ? `ext. ${extensions.find((entry: any) => entry.id === item.extension_id)?.extension ?? 'unassigned'} — ${item.department || 'Team'}`
              : item.destination,
          enabled: item.enabled,
        }))}
      />

      <section className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-black">Numbers</h2>
          {numbers.length ? (
            <ul className="mt-3 divide-y divide-slate-100">
              {numbers.map((item: any) => (
                <li
                  key={item.id}
                  className="grid min-w-0 gap-3 py-4 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                >
                  <span>
                    <b>{item.label}</b>
                    <br />
                    <span className="text-slate-600">
                      {formatUsPhone(item.e164)} ·{' '}
                      {item.source === 'external_forwarding'
                        ? 'owned elsewhere / forwarding only'
                        : 'workspace number'}
                    </span>
                  </span>
                  <span className="w-fit rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800">
                    {item.source === 'external_forwarding'
                      ? item.status === 'active'
                        ? 'active — verified on PBX'
                        : 'pending — awaiting PBX verification'
                      : item.status}
                  </span>
                  <form
                    action={assignPhoneNumber}
                    className="grid w-full min-w-0 gap-2 sm:col-span-2 sm:grid-cols-[minmax(0,1fr)_5rem_auto]"
                  >
                    <input type="hidden" name="phoneNumberId" value={item.id} />
                    <select
                      name="profileId"
                      defaultValue={item.assigned_profile_id ?? ''}
                      aria-label={`Assign ${item.label}`}
                      className="min-h-11 min-w-11 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    >
                      <option value="">Unassigned</option>
                      {phoneNumberProfileChoices(numberHolders, item.assigned_profile_id).map((profile: any) => (
                        <option key={profile.id} value={profile.id}>
                          {phoneProfileLabel(profile)}
                        </option>
                      ))}
                    </select>
                    <input
                      name="extension"
                      inputMode="numeric"
                      pattern={PHONE_EXTENSION_PATTERN}
                      defaultValue={item.extension ?? ''}
                      placeholder="Ext."
                      aria-label={`Extension for ${item.label}`}
                      className="min-h-11 min-w-11 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                    />
                    <button className="min-h-11 min-w-11 rounded-lg bg-slate-950 px-3 py-1.5 text-xs font-bold text-white">
                      Assign
                    </button>
                  </form>
                  {item.source === 'external_forwarding' && !item.is_primary ? (
                    <form action={removeExternalNumber}>
                      <input type="hidden" name="phoneNumberId" value={item.id} />
                      <button className="min-h-11 min-w-11 rounded-lg border border-rose-300 px-2 py-1 text-xs font-bold text-rose-700">
                        Remove
                      </button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-slate-600">No numbers attached yet.</p>
          )}
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-black">PWA call routes (one row per destination)</h2>
          {destinations.length ? (
            <ul className="mt-3 divide-y divide-slate-100">
              {destinations.map((item: any) => {
                // One row per phone_destinations row, not per extension: two
                // destination rows can point at the same extension, so render
                // the person's name with the extension to make that visible
                // as "same person twice" rather than "two extensions".
                const routeExtension =
                  item.destination_type === 'webrtc' && item.extension_id
                    ? extensions.find((entry: any) => entry.id === item.extension_id)
                    : undefined;
                // Enabling a paused webrtc route while another enabled route
                // already rings the same extension would violate the
                // one-enabled-destination-per-extension index, so the Enable
                // button is disabled instead of offering a doomed action.
                const anotherEnabledRouteForExtension =
                  item.destination_type === 'webrtc' &&
                  item.extension_id &&
                  !item.enabled &&
                  destinations.some(
                    (other: any) =>
                      other.id !== item.id &&
                      other.destination_type === 'webrtc' &&
                      other.extension_id === item.extension_id &&
                      other.enabled,
                  );
                return (
                  <li
                    key={item.id}
                    className="grid gap-3 py-3 text-sm md:grid-cols-[minmax(0,1fr)_auto] md:items-center"
                  >
                    <span>
                      <b>{item.name}</b>
                      {item.department ? (
                        <span className="ml-2 text-xs text-slate-500">{item.department}</span>
                      ) : null}
                      <br />
                      <span className="text-slate-600">
                        {item.destination_type === 'webrtc'
                          ? routeExtension
                            ? `PWA extension ${routeExtension.extension} — ${routeExtension.display_name || routeExtension.department || 'unassigned'}`
                            : 'PWA extension unassigned'
                          : item.destination_type === 'phone'
                            ? `Main Office fallback · ${formatUsPhone(item.destination)}`
                            : 'PARIS / voicemail route'}{' '}
                        · rings {item.ring_seconds}s
                      </span>
                    </span>
                    <DestinationControls
                      id={item.id}
                      enabled={item.enabled}
                      isDefault={system?.default_destination_id === item.id}
                      extension={routeExtension?.extension}
                      enableBlocked={anotherEnabledRouteForExtension}
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-slate-600">
              Assign a Program Holder extension to create the first PWA call route.
            </p>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-indigo-700" />
          <h2 className="font-black">Active call routes</h2>
        </div>
        {menuOptions.length ? (
          <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {menuOptions.map((item: any) => {
              // Digit 0 is the operator menu digit, not a person: it resolves
              // to the admin extension. Resolve the destination row to its
              // extension the same way the PWA-routes section does, so the
              // link reads explicitly, e.g. "Press or say 0 — Operator →
              // rings Elizabeth Greene (ext. 100)".
              const routeDestination = destinations.find(
                (dest: any) => dest.id === item.destination_id,
              );
              const routeExtension =
                routeDestination?.destination_type === 'webrtc' &&
                routeDestination.extension_id
                  ? extensions.find((entry: any) => entry.id === routeDestination.extension_id)
                  : undefined;
              const routeTarget = routeExtension
                ? `${routeExtension.display_name || routeExtension.department || `Extension ${routeExtension.extension}`} (ext. ${routeExtension.extension})`
                : item.destination?.name ?? 'unassigned';
              return (
                <div key={item.id} className="rounded-xl border border-slate-200 p-4">
                  <p className="font-black">
                    Press or say {item.digit}
                    {Number(item.digit) === 0 ? ' — Operator' : `: ${item.label}`}
                  </p>
                  <p className="mt-1 text-sm text-slate-600">Rings {routeTarget}</p>
                {item.spoken_keywords?.length ? (
                  <p className="mt-2 text-xs text-slate-500">
                    Keywords: {item.spoken_keywords.join(', ')}
                  </p>
                ) : null}
                <form action={removeMenuOption} className="mt-3">
                  <input type="hidden" name="menuOptionId" value={item.id} />
                  <button className="min-h-11 min-w-11 rounded-lg border border-rose-300 px-2 py-1 text-xs font-bold text-rose-700">
                    Remove route
                  </button>
                </form>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-3 text-sm text-slate-600">No menu routes configured yet.</p>
        )}
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-black">Extension and phone directory</h2>
        <p className="mt-1 text-sm text-slate-600">
          Each Program Holder sees their own extension and assigned business line in their
          dashboard.
        </p>
        <form
          action={saveProgramHolderExtension}
          className="mt-4 grid gap-3 md:grid-cols-[1fr_8rem_1fr_auto]"
        >
          <select
            name="profileId"
            required
            className="min-h-11 min-w-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">Choose Program Holder</option>
            {programHolders.map((profile: any) => (
              <option key={profile.id} value={profile.id}>
                {phoneProfileLabel(profile)}
              </option>
            ))}
          </select>
          <input
            name="extension"
            required
            inputMode="numeric"
            pattern={PHONE_EXTENSION_PATTERN}
            placeholder="Extension"
            className="min-h-11 min-w-11 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            name="department"
            placeholder="Program or department"
            className="min-h-11 min-w-11 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button className="min-h-11 min-w-11 rounded-lg bg-indigo-700 px-4 py-2 text-sm font-black text-white">
            Save extension
          </button>
        </form>
        {directoryEntries.length ? (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-950 text-white">
                <tr>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Department</th>
                  <th className="px-3 py-2">Extension</th>
                  <th className="px-3 py-2">Phone number</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {directoryEntries.map((entry: any) => {
                  const assigned = numbers.find(
                    (number: any) => number.assigned_profile_id === entry.profile_id,
                  );
                  const primary = numbers.find((number: any) => number.is_primary);
                  return (
                    <tr key={entry.id} className="border-t border-slate-200">
                      <td className="px-3 py-2 font-bold">{entry.display_name}</td>
                      <td className="px-3 py-2">{entry.department || '—'}</td>
                      <td className="px-3 py-2">{entry.extension}</td>
                      <td className="px-3 py-2">{formatUsPhone((assigned || primary)?.e164)}</td>
                      <td className="px-3 py-2">
                        <form action={toggleExtension} className="flex items-center gap-2">
                          <input type="hidden" name="extensionId" value={entry.id} />
                          <input type="hidden" name="enabled" value={String(!entry.enabled)} />
                          <span>{entry.enabled ? 'Active' : 'Paused'}</span>
                          <button className="min-h-11 min-w-11 rounded border px-2 py-1 text-xs font-bold">
                            {entry.enabled ? 'Pause' : 'Enable'}
                          </button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-4 text-sm text-slate-600">No extensions assigned yet.</p>
        )}
      </section>
      <aside className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
        <b>Number protection:</b> external numbers remain with their current provider. Elevate only
        stores an external number after an administrator intentionally adds it as forwarding-only.
      </aside>
    </main>
  );
}
