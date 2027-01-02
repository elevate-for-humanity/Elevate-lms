import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { checkBarberSuspension, checkBillingHold } from '@/lib/barber/suspension';
import { sendEmail } from '@/lib/email/service';
import { emitEvent } from '@/lib/events/emit';
import { APPRENTICE_TIMECLOCK_URL } from '@/lib/portal/apprenticeship-portal-paths';
import { getTimeclockWeekEnding, getTimeclockWorkDate } from '@/lib/timeclock/work-date';
import { APPRENTICE_TIME_POLICY } from '@/lib/timeclock/policy';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

const MAX_ACCURACY_M = 50;
const LUNCH_DURATION_MINUTES = 60;
const ADMIN_EMAIL = 'elevate4humanityedu@gmail.com';

type TimeclockAction = 'clock_in' | 'lunch_start' | 'lunch_end' | 'clock_out';

type ActionPayload = {
  action: TimeclockAction;
  apprentice_id?: string;
  program_id?: string;
  site_id: string;
  progress_entry_id?: string;
  lat: number;
  lng: number;
  accuracy_m?: number;
  offline_submission?: boolean;
  client_recorded_at?: string;
};

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number) {
  const earthRadiusM = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return earthRadiusM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function writeComplianceAlert(
  db: any,
  alertType: string,
  details: Record<string, unknown>,
) {
  const message =
    alertType === 'geofence_violation'
      ? `Geofence violation: ${details.student_name ?? details.apprentice_id} — ${details.distance_m}m from ${details.site_name ?? 'site'} (allowed ${details.radius_m}m) during ${details.action}`
      : alertType === 'missing_lunch'
        ? `No lunch break recorded for ${details.shift_hours}h shift`
        : alertType === 'excessive_lunch'
          ? `Lunch exceeded standard: ${details.lunch_minutes}min (standard ${details.standard_minutes}min)`
          : alertType === 'timeclock_stale_open_punch'
            ? `${details.stale_count} earlier shift(s) for ${details.student_name ?? details.apprentice_id} were never clocked out (${details.stale_work_dates}). Resolve with the apprentice schedule before crediting any hours.`
            : alertType.replace(/_/g, ' ');

  const { error } = await db.from('admin_alerts').insert({
    alert_type: alertType,
    severity: 'warning',
    apprentice_id: details.apprentice_id ?? null,
    progress_entry_id: details.progress_entry_id ?? null,
    site_id: details.site_id ?? null,
    message,
    metadata: details,
    created_at: new Date().toISOString(),
  });

  // Concurrent duplicate alerts are coalesced by the partial unique index.
  if (error && error.code !== '23505') logger.error('[Timeclock] compliance alert insert failed', error);
}

async function emitGeofenceEvidence(params: {
  userId: string;
  apprenticeId: string;
  studentName: string;
  progressEntryId?: string | null;
  siteId: string;
  siteName: string | null;
  action: TimeclockAction;
  lat: number;
  lng: number;
  accuracyM: number | null;
  distanceM: number;
  radiusM: number;
  accepted: boolean;
}) {
  const eventType = params.accepted
    ? 'timeclock.geofence_verified'
    : 'timeclock.geofence_violation';

  await emitEvent(eventType, 'compliance', {
    severity: params.accepted ? 'info' : 'warning',
    actor_type: 'user',
    actor_id: params.userId,
    subject_id: params.progressEntryId ?? params.siteId,
    subject_type: params.progressEntryId ? 'progress_entry' : 'apprentice_site',
    payload: {
      apprentice_id: params.apprenticeId,
      student_name: params.studentName,
      progress_entry_id: params.progressEntryId ?? null,
      site_id: params.siteId,
      site_name: params.siteName,
      action: params.action,
      lat: params.lat,
      lng: params.lng,
      accuracy_m: params.accuracyM,
      distance_m: params.distanceM,
      radius_m: params.radiusM,
      accepted: params.accepted,
      evaluated_at: new Date().toISOString(),
    },
    message: params.accepted
      ? `Geofence verified: ${params.studentName} — ${params.distanceM}m from ${params.siteName ?? 'site'} during ${params.action}`
      : `Geofence violation: ${params.studentName} — ${params.distanceM}m from ${params.siteName ?? 'site'} during ${params.action}`,
  }).catch((error) => logger.warn('[Timeclock] geofence event emission failed', error));
}

async function notifyClockIn(
  db: any,
  params: { entryId: string; userId: string; siteName: string | null; clockInAt: string },
) {
  await db
    .from('notifications')
    .insert({
      user_id: params.userId,
      type: 'ojt',
      title: 'Clock-in recorded',
      message: `Your clock-in was recorded${params.siteName ? ` at ${params.siteName}` : ''}.`,
      action_label: 'View timeclock',
      action_url: APPRENTICE_TIMECLOCK_URL,
      link: APPRENTICE_TIMECLOCK_URL,
      read: false,
      metadata: {
        progress_entry_id: params.entryId,
        site_name: params.siteName,
        clock_in_at: params.clockInAt,
      },
      idempotency_key: `timeclock-clock-in-${params.entryId}-${params.userId}`,
    })
    .then(() => {}, () => {});
}

async function notifyAdminsOfClockAttempt(
  db: any,
  params: {
    userId: string;
    apprenticeId?: string | null;
    siteId?: string | null;
    siteName?: string | null;
    successful: boolean;
    reason?: string | null;
    code?: string | null;
    progressEntryId?: string | null;
    attemptedAt: string;
    action?: 'clock_in' | 'clock_out';
  },
) {
  const [{ data: profile }, { data: admins }] = await Promise.all([
    db.from('profiles').select('full_name,first_name,last_name,email').eq('id', params.userId).maybeSingle(),
    db.from('profiles').select('id').in('role', ['admin', 'super_admin']),
  ]);
  const learner = profile?.full_name
    || [profile?.first_name, profile?.last_name].filter(Boolean).join(' ')
    || profile?.email || params.userId;
  const clockAction = params.action || 'clock_in';
  const label = clockAction === 'clock_out' ? 'clock-out' : 'clock-in';
  const verb = clockAction === 'clock_out' ? 'clock out' : 'clock in';
  const outcome = params.successful ? `Successful ${label}` : `${label} blocked`;
  const site = params.siteName || params.siteId || 'unresolved site';
  const reason = params.successful ? `${label} accepted; hours remain subject to review.` : params.reason || `${label} was not accepted.`;
  const rows = (admins || []).map((admin: any) => ({
    user_id: admin.id,
    type: 'ojt',
    title: `${outcome}: ${learner}`,
    message: `${learner} — ${site}. ${reason}`,
    action_label: 'Review timeclock',
    action_url: '/apprenticeships',
    link: '/apprenticeships',
    read: false,
    metadata: {
      learner_user_id: params.userId,
      student_name: learner,
      action: clockAction,
      apprentice_id: params.apprenticeId || null,
      site_id: params.siteId || null,
      site_name: params.siteName || null,
      successful: params.successful,
      reason: params.reason || null,
      code: params.code || null,
      progress_entry_id: params.progressEntryId || null,
      attempted_at: params.attemptedAt,
    },
    idempotency_key: `admin-${clockAction}-${admin.id}-${params.userId}-${params.successful ? 'success' : 'failed'}-${params.progressEntryId || params.attemptedAt}`,
  }));
  if (rows.length) {
    const { error } = await db.from('notifications').insert(rows);
    if (error) logger.warn('[Timeclock] admin clock notification failed', error);
  }
  // The geofence path already sends a detailed named email.
  if (params.code === 'OUTSIDE_GEOFENCE') return;
  await sendEmail({
    to: ADMIN_EMAIL,
    subject: `${outcome}: ${learner}`,
    text: `${learner} attempted to ${verb} at ${site} on ${params.attemptedAt}. ${reason}`,
    html: `<p><strong>${escapeHtml(outcome)}</strong></p><p>${escapeHtml(learner)} attempted to ${verb} at ${escapeHtml(site)} on ${escapeHtml(params.attemptedAt)}.</p><p>${escapeHtml(reason)}</p>`,
  }).catch((error) => logger.warn('[Timeclock] admin clock email failed', error));
}

function validateCoordinates(lat: number, lng: number, accuracyM?: number) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return 'Valid GPS coordinates are required';
  }
  if (accuracyM !== undefined && (!Number.isFinite(accuracyM) || accuracyM < 0 || accuracyM > MAX_ACCURACY_M)) {
    return `GPS accuracy must be between 0 and ${MAX_ACCURACY_M} meters`;
  }
  return null;
}

async function _POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const body = (await request.json()) as ActionPayload;
    const {
      action,
      apprentice_id,
      program_id,
      site_id,
      progress_entry_id,
      lat,
      lng,
      accuracy_m,
    } = body;

    if (!['clock_in', 'lunch_start', 'lunch_end', 'clock_out'].includes(action) || !site_id) {
      return NextResponse.json({ error: 'Valid action and site_id are required' }, { status: 400 });
    }

    const coordinateError = validateCoordinates(lat, lng, accuracy_m);
    if (coordinateError && body.offline_submission !== true) {
      return NextResponse.json({ error: coordinateError }, { status: 400 });
    }

    const authClient = await createClient();
    const verifiedSession = await getVerifiedUser(authClient);
    if (verifiedSession.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession.user;
    const authError = verifiedSession.error;
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const db = await requireAdminClient();
    if (!db) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

    const suspended = await checkBarberSuspension(user.id, db);
    if (suspended) return suspended;
    const billingHeld = await checkBillingHold(user.id, db);
    if (billingHeld) return billingHeld;

    const { data: apprentice } = await db
      .from('apprentices')
      .select('id, employer_id, shop_id, program_id, created_at')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .maybeSingle();

    if (!apprentice) {
      return NextResponse.json({ error: 'No active apprentice profile found' }, { status: 403 });
    }
    if (apprentice_id && apprentice_id !== apprentice.id) {
      return NextResponse.json({ error: 'Forbidden: apprentice_id does not match authenticated user' }, { status: 403 });
    }

    if (body.offline_submission === true) {
      const attemptedAt = typeof body.client_recorded_at === 'string' ? Date.parse(body.client_recorded_at) : NaN;
      if (!apprentice_id || !Number.isFinite(attemptedAt)) {
        return NextResponse.json({ error: 'Recorded time and apprentice are required for review.' }, { status: 400 });
      }
      const { data: assignedSite, error: siteLookupError } = await db.from('apprentice_sites')
        .select('id,name').eq('id', site_id).eq('shop_id', apprentice.shop_id || apprentice.employer_id).maybeSingle();
      if (siteLookupError) return NextResponse.json({ error: 'Site lookup unavailable' }, { status: 503 });
      if (!assignedSite) return NextResponse.json({ error: 'Assigned site required' }, { status: 403 });
      const recordedAt = new Date(attemptedAt).toISOString();
      const reviewId = createHash('sha256').update(JSON.stringify([user.id, site_id, action, recordedAt])).digest('hex').slice(0, 32);
      const { error } = await db.from('admin_alerts').upsert({
        id: reviewId, alert_type: 'timeclock', severity: 'warning', apprentice_id: apprentice.id,
        site_id, message: `Review delayed ${action} at ${assignedSite.name} for ${recordedAt}. Check existing shifts before correcting attendance.`,
        metadata: { user_id: user.id, action, client_recorded_at: recordedAt, location_captured: !coordinateError,
          ...(coordinateError ? {} : { lat, lng, accuracy_m }) },
      }, { onConflict: 'id', ignoreDuplicates: true });
      if (error) return NextResponse.json({ error: 'Attendance review unavailable' }, { status: 503 });
      return NextResponse.json({ pending_review: true }, { status: 202 });
    }

    const { data: studentProfile } = await db.from('profiles')
      .select('full_name,first_name,last_name,email').eq('id', user.id).maybeSingle();
    const studentName = studentProfile?.full_name
      || [studentProfile?.first_name, studentProfile?.last_name].filter(Boolean).join(' ')
      || studentProfile?.email || user.email || `Apprentice ${apprentice.id}`;

    // Identity verification is NOT enforced at the mutation boundary
    // (owner policy, Dec 7, 2026): identity documents never block clock-in.
    // Identity state is reported for follow-up only, via the timeclock
    // context route and the apprentice home — it is not evaluated here.

    let resolvedProgramId = apprentice.program_id;
    if (action === 'clock_in') {
      let query = db.from('program_enrollments').select('program_id')
        .or(`user_id.eq.${user.id},student_id.eq.${user.id}`)
        .in('status', ['active', 'enrolled', 'in_progress', 'confirmed'])
        .is('revoked_at', null).is('suspended_at', null).is('cancelled_at', null);
      if (apprentice.program_id) query = query.eq('program_id', apprentice.program_id);
      const { data: enrollment, error } = await query
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (error) return NextResponse.json({ error: 'Enrollment unavailable' }, { status: 503 });
      resolvedProgramId = enrollment?.program_id;
      if (!resolvedProgramId || (program_id && program_id !== resolvedProgramId)) {
        return NextResponse.json({ error: 'Active apprenticeship enrollment required' }, { status: 403 });
      }
    }

    const { data: site, error: siteError } = await db
      .from('apprentice_sites')
      .select('id, latitude, longitude, radius_meters, name, shop_id, partner_id')
      .eq('id', site_id)
      .eq('is_active', true)
      .maybeSingle();
    if (siteError || !site) return NextResponse.json({ error: 'Site not found' }, { status: 404 });

    const assignedShopId = apprentice.shop_id || apprentice.employer_id;
    if (!assignedShopId || site.shop_id !== assignedShopId) {
      return NextResponse.json({ error: 'Forbidden: selected site is not assigned to apprentice' }, { status: 403 });
    }

    if (site.latitude == null || site.longitude == null || Math.abs(Number(site.latitude)) > 90 ||
        Math.abs(Number(site.longitude)) > 180 || !(Number(site.radius_meters) > 0)) {
      return NextResponse.json({ error: 'Training site location is not configured.' }, { status: 409 });
    }
    const distanceM = Math.round(haversineDistance(lat, lng, Number(site.latitude), Number(site.longitude)));
    const radiusM = Number(site.radius_meters);
    const accepted = distanceM <= radiusM;

    if (!accepted) {
      const details = {
        apprentice_id: apprentice.id,
        student_name: studentName,
        learner_user_id: user.id,
        progress_entry_id: progress_entry_id ?? null,
        site_id,
        site_name: site.name,
        action,
        distance_m: distanceM,
        radius_m: radiusM,
        lat,
        lng,
        accuracy_m: accuracy_m ?? null,
        timestamp: new Date().toISOString(),
      };
      await writeComplianceAlert(db, 'geofence_violation', details);
      await emitGeofenceEvidence({
        userId: user.id,
        apprenticeId: apprentice.id,
        studentName,
        progressEntryId: progress_entry_id,
        siteId: site_id,
        siteName: site.name ?? null,
        action,
        lat,
        lng,
        accuracyM: accuracy_m ?? null,
        distanceM,
        radiusM,
        accepted: false,
      });
      const actionLabel: Record<TimeclockAction, string> = {
        clock_in: 'clock in',
        lunch_start: 'start lunch',
        lunch_end: 'end lunch',
        clock_out: 'clock out',
      };
      const siteLabel = site.name ?? 'your approved work site';
      const studentGuidance =
        action === 'clock_out'
          ? 'You must clock out at your school or assigned site before leaving. Your day\'s hours are blocked from automatic credit pending attendance review. Time away does not count. Contact your supervisor and Elevate with your actual departure time.'
          : action === 'clock_in'
            ? 'You must be inside the shop radius to clock in. Enter the approved radius and try again.'
            : 'You must be inside the shop radius to record this timeclock action. Return to the approved radius and try again.';
      const studentSubject = `Timeclock ${actionLabel[action]} blocked — outside shop radius`;
      const escapedSiteLabel = escapeHtml(siteLabel);
      const studentText = `Your attempt to ${actionLabel[action]} at ${siteLabel} was blocked because you were ${distanceM} meters from the shop. The allowed radius is ${radiusM} meters. No time was recorded. ${studentGuidance}`;
      const studentHtml = `<p>Your attempt to <strong>${actionLabel[action]}</strong> at <strong>${escapedSiteLabel}</strong> was blocked because you were outside the approved shop radius.</p><p>Your distance from the shop: <strong>${distanceM} meters</strong><br />Allowed radius: <strong>${radiusM} meters</strong></p><p><strong>No time was recorded for this action.</strong></p><p>${studentGuidance}</p>`;

      await db
        .from('notifications')
        .insert({
          user_id: user.id,
          type: 'ojt',
          title: studentSubject,
          message: studentText,
          action_label: 'Open timeclock',
          action_url: APPRENTICE_TIMECLOCK_URL,
          link: APPRENTICE_TIMECLOCK_URL,
          read: false,
          metadata: details,
          idempotency_key: `timeclock-geofence-${user.id}-${action}-${details.timestamp}`,
        })
        .then(
          () => {},
          (error: unknown) => logger.warn('[Timeclock] student geofence notification failed', error),
        );

      const emailJobs = [
        sendEmail({
          to: ADMIN_EMAIL,
          subject: `Geofence violation: ${studentName} — ${site.name ?? site_id}`,
          text: `Blocked ${action}: ${studentName} at ${siteLabel} on ${details.timestamp}. Apprentice ID: ${apprentice.id}. Reported distance: ${distanceM}m (allowed ${radiusM}m). No time was accepted for this action. ${studentGuidance}`,
          html: `<p>Blocked <strong>${action}</strong> for <strong>${escapeHtml(studentName)}</strong> at ${escapedSiteLabel}.</p><p>Attempted at: ${details.timestamp}<br />Apprentice ID: ${apprentice.id}</p><p>Reported distance: ${distanceM}m; allowed radius: ${radiusM}m.</p><p>No time was accepted for this action.</p><p>${escapeHtml(studentGuidance)}</p>`,
        }),
      ];
      if (user.email && user.email.toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
        emailJobs.push(
          sendEmail({
            to: user.email,
            subject: studentSubject,
            text: studentText,
            html: studentHtml,
          }),
        );
      }
      await Promise.allSettled(emailJobs).then((results) => {
        results.forEach((result) => {
          if (result.status === 'rejected') {
            logger.warn('[Timeclock] geofence email failed', result.reason);
          }
        });
      });
      if (action === 'clock_in' || action === 'clock_out') {
        await notifyAdminsOfClockAttempt(db, {
          action,
          userId: user.id,
          apprenticeId: apprentice.id,
          siteId: site_id,
          siteName: site.name ?? null,
          successful: false,
          reason: studentText,
          code: 'OUTSIDE_GEOFENCE',
          attemptedAt: details.timestamp,
        });
      }
      return NextResponse.json(
        {
          error: 'Outside geofence',
          message: studentText,
          action,
          distance_m: distanceM,
          radius_m: radiusM,
        },
        { status: 403 },
      );
    }

    const now = new Date();
    const serverNow = now.toISOString();
    const serverDate = getTimeclockWorkDate(now);
    const weekEnding = getTimeclockWeekEnding(serverDate);
    const normalizedAccuracy = accuracy_m === undefined ? null : Math.round(accuracy_m);

    if (action === 'clock_in') {
      const staleTheoryCutoff = new Date(Date.now() - 2 * 60 * 1000).toISOString();
      await db
        .from('theory_activity_sessions')
        .update({ status: 'completed', ended_at: serverNow, updated_at: serverNow })
        .eq('user_id', user.id)
        .eq('status', 'active')
        .lt('last_heartbeat_at', staleTheoryCutoff);
      const { data: activeTheorySession } = await db
        .from('theory_activity_sessions')
        .select('id')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .gte('last_heartbeat_at', staleTheoryCutoff)
        .limit(1)
        .maybeSingle();
      if (activeTheorySession) {
        await notifyAdminsOfClockAttempt(db, { userId: user.id, apprenticeId: apprentice.id, siteId: site_id, siteName: site.name ?? null, successful: false, reason: 'An active theory lesson blocked OJL clock-in.', code: 'THEORY_SESSION_ACTIVE', attemptedAt: serverNow });
        return NextResponse.json(
          {
            error: 'Close or pause the active theory lesson before clocking into OJL.',
            code: 'THEORY_SESSION_ACTIVE',
          },
          { status: 409 },
        );
      }

      const { data: weeklyEntries } = await db
        .from('progress_entries')
        .select('hours_worked')
        .eq('apprentice_id', apprentice.id)
        .eq('week_ending', weekEnding)
        .not('clock_out_at', 'is', null);
      const weeklyOjlHours = (weeklyEntries || []).reduce(
        (sum: number, row: any) => sum + Number(row.hours_worked || 0),
        0,
      );
      const weekStart = new Date(`${weekEnding}T12:00:00Z`);
      weekStart.setUTCDate(weekStart.getUTCDate() - 6);
      const weekStartDate = weekStart.toISOString().slice(0, 10);
      const { data: weeklyTheoryEntries } = await db
        .from('apprenticeship_rti_entries')
        .select('minutes_verified')
        .eq('user_id', user.id)
        .eq('status', 'verified')
        .gte('instruction_date', weekStartDate)
        .lte('instruction_date', weekEnding);
      const weeklyTheoryHours = (weeklyTheoryEntries || []).reduce(
        (sum: number, row: any) => sum + Number(row.minutes_verified || 0) / 60,
        0,
      );
      if (weeklyOjlHours + weeklyTheoryHours >= APPRENTICE_TIME_POLICY.weeklyCombinedMaxHours) {
        await notifyAdminsOfClockAttempt(db, { userId: user.id, apprenticeId: apprentice.id, siteId: site_id, siteName: site.name ?? null, successful: false, reason: 'Combined weekly OJL and RTI limit reached.', code: 'WEEKLY_COMBINED_LIMIT_REACHED', attemptedAt: serverNow });
        return NextResponse.json(
          {
            error: `The ${APPRENTICE_TIME_POLICY.weeklyCombinedMaxHours}-hour combined weekly OJL and RTI limit has been reached. Clock-in is disabled until the next work week.`,
            code: 'WEEKLY_COMBINED_LIMIT_REACHED',
          },
          { status: 409 },
        );
      }

      if (weeklyOjlHours >= APPRENTICE_TIME_POLICY.weeklyOjlMaxHours) {
        await notifyAdminsOfClockAttempt(db, { userId: user.id, apprenticeId: apprentice.id, siteId: site_id, siteName: site.name ?? null, successful: false, reason: 'Weekly OJL limit reached.', code: 'WEEKLY_OJL_LIMIT_REACHED', attemptedAt: serverNow });
        return NextResponse.json(
          {
            error: `The ${APPRENTICE_TIME_POLICY.weeklyOjlMaxHours}-hour weekly OJL limit has been reached.`,
            code: 'WEEKLY_OJL_LIMIT_REACHED',
          },
          { status: 409 },
        );
      }

      const { data: openShift } = await db
        .from('progress_entries')
        .select('id, site_id, clock_in_at')
        .eq('apprentice_id', apprentice.id)
        .eq('work_date', serverDate)
        .not('clock_in_at', 'is', null)
        .is('clock_out_at', null)
        .order('clock_in_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (openShift) {
        if (openShift.site_id !== site_id) {
          return NextResponse.json({ error: 'Already clocked in at another site.', code: 'ALREADY_CLOCKED_IN' }, { status: 409 });
        }
        return NextResponse.json({
          success: true,
          action,
          progress_entry_id: openShift.id,
          clock_in_at: openShift.clock_in_at,
          already_clocked_in: true,
        });
      }

      let resolvedPartnerId = apprentice.employer_id || site.partner_id || null;
      if (!resolvedPartnerId && site.shop_id) {
        const { data: shop } = await db
          .from('shops')
          .select('partner_id')
          .eq('id', site.shop_id)
          .maybeSingle();
        resolvedPartnerId = shop?.partner_id ?? null;
      }
      if (!resolvedPartnerId) {
        await writeComplianceAlert(db, 'timeclock_configuration_error', {
          apprentice_id: apprentice.id,
          site_id,
          shop_id: site.shop_id,
          reason: 'partner_not_resolved',
          action,
          timestamp: serverNow,
        });
        logger.warn('[Timeclock] no partner configured for apprentice site', {
          apprentice_id: apprentice.id,
          site_id,
          shop_id: site.shop_id,
        });
        await notifyAdminsOfClockAttempt(db, { userId: user.id, apprenticeId: apprentice.id, siteId: site_id, siteName: site.name ?? null, successful: false, reason: 'Training site is not connected to a program partner.', code: 'PARTNER_NOT_RESOLVED', attemptedAt: serverNow });
        return NextResponse.json(
          { error: 'This training site is not connected to a program partner. Contact support.' },
          { status: 409 },
        );
      }

      const clockInValues = {
        apprentice_id: apprentice.id,
        partner_id: resolvedPartnerId,
        program_id: resolvedProgramId,
        submitted_by: user.id,
        site_id,
        work_date: serverDate,
        week_ending: weekEnding,
        hours_worked: 0,
        clock_in_at: serverNow,
        clock_in_lat: lat,
        clock_in_lng: lng,
        clock_in_accuracy_m: normalizedAccuracy,
        last_known_lat: lat,
        last_known_lng: lng,
        last_location_at: serverNow,
        status: 'submitted',
        auto_clocked_out: false,
      };

      // Progress forms can create a current-day draft before the apprentice
      // reaches the timeclock. Reuse that draft instead of inserting a second
      // row. Historical drafts are deliberately ignored and never block a new
      // day's shift.
      const { data: currentDraft } = await db
        .from('progress_entries')
        .select('id')
        .eq('apprentice_id', apprentice.id)
        .eq('work_date', serverDate)
        .eq('status', 'draft')
        .is('clock_in_at', null)
        .is('clock_out_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const entryWrite = currentDraft
        ? db.from('progress_entries').update(clockInValues).eq('id', currentDraft.id).is('clock_in_at', null)
        : db.from('progress_entries').insert(clockInValues);
      const { data: newEntry, error: insertError } = await entryWrite
        .select('id,clock_in_at')
        .single();

      if (insertError?.code === '23505' || (currentDraft && insertError?.code === 'PGRST116')) {
        const { data: existing } = await db.from('progress_entries')
          .select('id,site_id,clock_in_at,clock_out_at').eq('apprentice_id', apprentice.id)
          .eq('work_date', serverDate).not('clock_in_at', 'is', null)
          .order('clock_in_at', { ascending: false }).limit(1).maybeSingle();
        if (existing?.clock_out_at) return NextResponse.json({ error: 'Today’s shift is already complete.' }, { status: 409 });
        if (existing && existing.site_id !== site_id) {
          return NextResponse.json({ error: 'Already clocked in at another site.', code: 'ALREADY_CLOCKED_IN' }, { status: 409 });
        }
        if (existing?.clock_in_at) return NextResponse.json({ success: true, action, progress_entry_id: existing.id,
          clock_in_at: existing.clock_in_at, already_clocked_in: true });
      }
      if (insertError || !newEntry?.clock_in_at) {
        await writeComplianceAlert(db, 'timeclock_persistence_error', {
          apprentice_id: apprentice.id,
          site_id,
          program_id: resolvedProgramId,
          partner_id: resolvedPartnerId,
          action,
          database_error: insertError?.message || 'unknown insert failure',
          timestamp: serverNow,
        });
        logger.error('[Timeclock] clock_in insert failed', insertError);
        await notifyAdminsOfClockAttempt(db, { userId: user.id, apprenticeId: apprentice.id, siteId: site_id, siteName: site.name ?? null, successful: false, reason: insertError?.message || 'Clock-in persistence failed.', code: 'TIMECLOCK_PERSISTENCE_ERROR', attemptedAt: serverNow });
        return NextResponse.json({ error: 'Failed to clock in' }, { status: 500 });
      }

      await emitGeofenceEvidence({
        userId: user.id,
        apprenticeId: apprentice.id,
        studentName,
        progressEntryId: newEntry.id,
        siteId: site_id,
        siteName: site.name ?? null,
        action,
        lat,
        lng,
        accuracyM: normalizedAccuracy,
        distanceM,
        radiusM,
        accepted: true,
      });
      await notifyClockIn(db, { entryId: newEntry.id, userId: user.id, siteName: site.name ?? null, clockInAt: newEntry.clock_in_at });
      await notifyAdminsOfClockAttempt(db, {
        userId: user.id,
        apprenticeId: apprentice.id,
        siteId: site_id,
        siteName: site.name ?? null,
        successful: true,
        progressEntryId: newEntry.id,
        attemptedAt: newEntry.clock_in_at,
      }).catch((error) => logger.warn('[Timeclock] clock-in notification failed after shift saved', error));

      // Stranded-punch surfacing (Dec 23, 2026): a prior-day punch that
      // was never clocked out used to sit invisible forever — the
      // same-day lookup above deliberately ignores historical drafts,
      // the geofence auto-close only fires on a heartbeat for that same
      // entry, and nothing else reconciled it (25 stranded punches
      // across 5 apprentices, Nov 3 – Dec 18, 2026, including two of
      // Reese Ewing's December shifts). Never invent a clock-out time
      // and never auto-credit hours: surface each stranded punch to
      // staff as a compliance alert so it is resolved with the
      // apprentice's actual schedule, while the student is not blocked.
      try {
        const { data: stalePunches } = await db
          .from('progress_entries')
          .select('id, work_date, clock_in_at')
          .eq('apprentice_id', apprentice.id)
          .not('clock_in_at', 'is', null)
          .is('clock_out_at', null)
          .is('hour_entry_id', null)
          .lt('work_date', serverDate)
          .order('work_date', { ascending: true });
        if (stalePunches && stalePunches.length > 0) {
          await writeComplianceAlert(db, 'timeclock_stale_open_punch', {
            apprentice_id: apprentice.id,
            student_name: studentName,
            stale_count: stalePunches.length,
            stale_entry_ids: stalePunches.map((p: any) => p.id),
            stale_work_dates: stalePunches.map((p: any) => p.work_date).join(', '),
          });
        }
      } catch (staleError) {
        logger.warn('[Timeclock] stale open-punch surfacing failed after clock-in saved', staleError);
      }

      return NextResponse.json({
        success: true,
        action,
        progress_entry_id: newEntry.id,
        clock_in_at: newEntry.clock_in_at,
        geofence_verified: true,
        distance_m: distanceM,
        radius_m: radiusM,
      });
    }

    if (!progress_entry_id) {
      return NextResponse.json({ error: `progress_entry_id required for ${action}` }, { status: 400 });
    }

    const { data: entry, error: entryError } = await db
      .from('progress_entries')
      .select('id, site_id, clock_in_at, clock_out_at, lunch_start_at, lunch_end_at, break_minutes')
      .eq('id', progress_entry_id)
      .eq('apprentice_id', apprentice.id)
      .maybeSingle();
    if (entryError || !entry) return NextResponse.json({ error: 'Progress entry not found' }, { status: 404 });
    if (entry.site_id !== site_id) {
      return NextResponse.json({ error: 'Selected site does not match the active shift' }, { status: 403 });
    }
    if (entry.clock_out_at) return NextResponse.json({ error: 'Shift already closed' }, { status: 400 });

    if (action === 'lunch_start') {
      if (entry.lunch_start_at) return NextResponse.json({ error: 'Lunch already started' }, { status: 400 });
      const { error } = await db.from('progress_entries').update({ lunch_start_at: serverNow }).eq('id', entry.id);
      if (error) return NextResponse.json({ error: 'Failed to start lunch' }, { status: 500 });
      return NextResponse.json({ success: true, action, progress_entry_id: entry.id, lunch_start_at: serverNow });
    }

    if (action === 'lunch_end') {
      if (!entry.lunch_start_at) return NextResponse.json({ error: 'Lunch not started' }, { status: 400 });
      if (entry.lunch_end_at) return NextResponse.json({ error: 'Lunch already ended' }, { status: 400 });
      const lunchMinutes = (new Date(serverNow).getTime() - new Date(entry.lunch_start_at).getTime()) / 60000;
      const { error } = await db.from('progress_entries').update({ lunch_end_at: serverNow }).eq('id', entry.id);
      if (error) return NextResponse.json({ error: 'Failed to end lunch' }, { status: 500 });
      if (lunchMinutes > LUNCH_DURATION_MINUTES) {
        await writeComplianceAlert(db, 'excessive_lunch', {
          apprentice_id: apprentice.id,
          progress_entry_id: entry.id,
          site_id,
          lunch_minutes: Math.round(lunchMinutes),
          standard_minutes: LUNCH_DURATION_MINUTES,
          timestamp: serverNow,
        });
      }
      return NextResponse.json({
        success: true,
        action,
        progress_entry_id: entry.id,
        lunch_end_at: serverNow,
        lunch_duration_minutes: Math.round(lunchMinutes),
        exceeded_standard: lunchMinutes > LUNCH_DURATION_MINUTES,
      });
    }

    const shiftHours = (new Date(serverNow).getTime() - new Date(entry.clock_in_at).getTime()) / 3600000;
    if (shiftHours >= 6 && !entry.lunch_start_at && !(Number('break_minutes' in entry ? entry.break_minutes : 0) > 0)) {
      await writeComplianceAlert(db, 'missing_lunch', {
        apprentice_id: apprentice.id,
        progress_entry_id: entry.id,
        site_id,
        shift_hours: Math.round(shiftHours * 10) / 10,
        timestamp: serverNow,
      });
    }

    const { data: completedEntry, error: clockOutError } = await db
      .from('progress_entries')
      .update({
        clock_out_at: serverNow,
        clock_out_lat: lat,
        clock_out_lng: lng,
        clock_out_accuracy_m: normalizedAccuracy,
        last_known_lat: lat,
        last_known_lng: lng,
        last_location_at: serverNow,
      })
      .eq('id', entry.id)
      .select('hours_worked')
      .single();
    if (clockOutError || !completedEntry) return NextResponse.json({ error: 'Failed to clock out' }, { status: 500 });

    await emitGeofenceEvidence({
      userId: user.id,
      apprenticeId: apprentice.id,
      studentName,
      progressEntryId: entry.id,
      siteId: site_id,
      siteName: site.name ?? null,
      action: 'clock_out',
      lat,
      lng,
      accuracyM: normalizedAccuracy,
      distanceM,
      radiusM,
      accepted: true,
    });

    await notifyAdminsOfClockAttempt(db, {
      userId: user.id,
      apprenticeId: apprentice.id,
      siteId: site_id,
      siteName: site.name ?? null,
      successful: true,
      action: 'clock_out',
      progressEntryId: entry.id,
      attemptedAt: serverNow,
    }).catch((error) => logger.warn('[Timeclock] clock-out notification failed after shift closed', error));

    // The database trigger writes the linked pending ledger entry atomically.
    // Return its persisted fractional hours; approval belongs to the review queue.
    const hoursWorked = Number(completedEntry.hours_worked);

    return NextResponse.json({
      success: true,
      action: 'clock_out',
      progress_entry_id: entry.id,
      clock_out_at: serverNow,
      hours_worked: hoursWorked,
      geofence_verified: true,
      distance_m: distanceM,
      radius_m: radiusM,
    });
  } catch (error) {
    logger.error(
      '[Timeclock] Unexpected error',
      normalizeError(error, 'Timeclock unexpected error'),
      getErrorContext(error),
    );
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export const POST = withApiAudit('/api/timeclock/action', _POST);
