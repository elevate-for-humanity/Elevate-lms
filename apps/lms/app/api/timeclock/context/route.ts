import { recordedHours, isOjlEntry } from '@/lib/apprenticeship/recorded-hours';
import { creditedHoursTotal, roundHours, verifiedTransferHours } from '@/lib/apprenticeship/hours-summary';
import { readHoursPages } from '@/lib/apprenticeship/admin-hours';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { getApprenticeshipRequiredHours } from '@/lib/compliance/apprenticeship';
import { evaluateIdentityClockEligibility } from '@/lib/identity/clock-eligibility';
import { getTimeclockWorkDate, getTimeclockWeekEnding } from '@/lib/timeclock/work-date';
import { APPRENTICE_TIME_POLICY } from '@/lib/timeclock/policy';
import { provisionMissingTimeclockSite } from '@/lib/timeclock/provision-site';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { loadCourseStartAlert } from '@/lib/apprenticeship/course-start-alert';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function _GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;
  const db = await requireAdminClient();
  const subject = await resolvePortalPreviewSubject(db, user?.id);
  if (!subject.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data: apprentice, error: apprenticeError } = await db
    .from('apprentices')
    .select('id, user_id, program_id, shop_id, employer_id, created_at')
    .eq('user_id', subject.userId)
    .eq('status', 'active')
    .maybeSingle();
  if (apprenticeError) return NextResponse.json({ error: 'Apprentice context unavailable' }, { status: 503 });
  const apprenticeSiteScopeId = apprentice?.shop_id || apprentice?.employer_id || null;
  // Identity state is informational only (owner policy, Dec 7, 2026): it is
  // reported on the response for follow-up and never gates clock-in, so a
  // failed identity lookup falls back to "no documents on file" instead of
  // taking the whole timeclock context down.
  const { data: identityDocuments } = apprentice
    ? await db
        .from('documents')
        .select('document_type,status,verification_status,verified,verified_by,metadata')
        .eq('user_id', subject.userId)
        .in('document_type', ['photo_id', 'government_id', 'identity'])
    : { data: [] };
  const { data: providerIdentity } = apprentice
    ? await db
        .from('id_verifications')
        .select('id')
        .eq('user_id', subject.userId)
        .in('status', ['approved', 'verified'])
        .limit(1)
        .maybeSingle()
    : { data: null };
  // The action endpoint validates apprentice_sites.id, so the context must
  // return that same canonical site identity. Returning shops.id here makes the
  // UI look configured but every clock action fail with "Site not found".
  if (apprenticeSiteScopeId && !subject.previewing) {
    try {
      await provisionMissingTimeclockSite(db, apprenticeSiteScopeId);
    } catch {
      return NextResponse.json({ error: 'Approved site configuration unavailable' }, { status: 503 });
    }
  }
  const { data: sites, error: sitesError } = apprenticeSiteScopeId
    ? await db
        .from('apprentice_sites')
        .select('id,name,latitude,longitude,radius_meters,shop_id,partner_id,is_active')
        .eq('shop_id', apprenticeSiteScopeId)
        .eq('is_active', true)
    : { data: [], error: null };
  if (sitesError) return NextResponse.json({ error: 'Approved sites unavailable' }, { status: 503 });
  const allowedSites = (sites || [])
    .filter(
      (site: any) =>
        site.latitude != null && Math.abs(Number(site.latitude)) <= 90 &&
        site.longitude != null && Math.abs(Number(site.longitude)) <= 180 &&
        Number.isFinite(Number(site.latitude)) &&
        Number.isFinite(Number(site.longitude)) &&
        Number.isFinite(Number(site.radius_meters)) &&
        Number(site.radius_meters) > 0,
    )
    .map((site: any) => ({
      id: site.id,
      name: site.name || 'Approved Host Shop',
      lat: Number(site.latitude),
      lng: Number(site.longitude),
      radius_m: Number(site.radius_meters),
      shopId: site.shop_id,
    }));

  let enrollmentQuery = db.from('program_enrollments').select('id,program_slug,program_id,transfer_hours,transfer_hours_verified')
    .or(`user_id.eq.${subject.userId},student_id.eq.${subject.userId}`)
    .in('status', ['active', 'enrolled', 'in_progress', 'confirmed'])
    .is('revoked_at', null).is('suspended_at', null).is('cancelled_at', null);
  if (apprentice?.program_id) enrollmentQuery = enrollmentQuery.eq('program_id', apprentice.program_id);
  const { data: enrollment, error: enrollmentError } = await enrollmentQuery
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (enrollmentError) return NextResponse.json({ error: 'Enrollment unavailable' }, { status: 503 });
  const { data: reviewedRequirements } = apprentice && enrollment?.id
    ? await db.from('enrollment_requirements')
        .select('requirement_type,verified_by')
        .eq('enrollment_id', enrollment.id)
        .eq('status', 'verified')
        .not('verified_by', 'is', null)
        .in('requirement_type', ['government_id', 'identity'])
    : { data: [] };
  const identity = evaluateIdentityClockEligibility(
    apprentice?.created_at,
    [
      ...(identityDocuments ?? []),
      ...(reviewedRequirements ?? []).map(requirement => ({
        document_type: requirement.requirement_type,
        status: 'verified',
        verified_by: requirement.verified_by,
      })),
    ],
    Boolean(providerIdentity),
  );
  const { data: program } = enrollment?.program_id
    ? await db.from('programs').select('name').eq('id', enrollment.program_id).maybeSingle()
    : { data: null };
  const transferHours = verifiedTransferHours(enrollment?.transfer_hours, enrollment?.transfer_hours_verified);
  let hoursCompleted = roundHours(transferHours);
  let recordedOjlHours = 0;
  if (enrollment?.program_slug) {
    try {
      const approvedHours = await readHoursPages<any>((from, to) => db.from('hour_entries')
        .select('id,accepted_hours,hours_claimed,source_type,category')
        .eq('user_id', subject.userId).eq('program_slug', enrollment.program_slug)
        .in('status', ['approved', 'locked']).order('id').range(from, to));
      recordedOjlHours = approvedHours.filter(isOjlEntry).reduce((sum, row) => sum + recordedHours(row), 0);
      // Canonical credited total (lib/apprenticeship/hours-summary): approved
      // OJL hours PLUS verified transfer credit, rounded. This route used to
      // omit transfer hours entirely, so the timeclock disagreed with the
      // apprentice hours page for every apprentice with transfer credit.
      hoursCompleted = creditedHoursTotal({
        approvedOjlHours: recordedOjlHours,
        transferHours: enrollment.transfer_hours,
        transferHoursVerified: enrollment.transfer_hours_verified,
      });
    } catch {
      return NextResponse.json({ error: 'Recorded hours unavailable' }, { status: 503 });
    }
  }

  let recentShifts: Array<Record<string, unknown>> = [];
  let activeShift = null;
  let completedToday = false;
  let weeklyOjlHours = 0;
  let weeklyTheoryRecordedHours = 0;
  let weeklyTheoryVerifiedHours = 0;
  if (apprentice) {
    const workDate = getTimeclockWorkDate();
    const weekEnding = getTimeclockWeekEnding(workDate);
    const weekStart = new Date(`${weekEnding}T12:00:00Z`);
    weekStart.setUTCDate(weekStart.getUTCDate() - 6);
    const weekStartDate = weekStart.toISOString().slice(0, 10);
    const weeklyResults = await Promise.all([
      db.from('progress_entries')
        .select('hours_worked')
        .eq('apprentice_id', apprentice.id)
        .gte('work_date', weekStartDate)
        .lte('work_date', weekEnding)
        .not('clock_out_at', 'is', null),
      db.from('apprenticeship_rti_entries')
        .select('minutes_verified')
        .eq('user_id', subject.userId)
        .eq('status', 'verified')
        .gte('instruction_date', weekStartDate)
        .lte('instruction_date', weekEnding),
      db.from('theory_activity_sessions')
        .select('active_seconds')
        .eq('user_id', subject.userId)
        .eq('week_ending', weekEnding),
    ]);
    if (weeklyResults.some(result => result.error)) {
      return NextResponse.json({ error: 'Weekly attendance unavailable' }, { status: 503 });
    }
    const [{ data: weeklyEntries }, { data: weeklyTheory }, { data: weeklyTheorySessions }] = weeklyResults;
    weeklyOjlHours = (weeklyEntries || []).reduce(
      (sum: number, row: any) => sum + Number(row.hours_worked || 0),
      0,
    );
    weeklyTheoryVerifiedHours = (weeklyTheory || []).reduce(
      (sum: number, row: any) => sum + Number(row.minutes_verified || 0) / 60,
      0,
    );
    weeklyTheoryRecordedHours = (weeklyTheorySessions || []).reduce(
      (sum: number, row: any) => sum + Number(row.active_seconds || 0) / 3600,
      0,
    );
    const { data: shifts, error: shiftError } = await db.from('progress_entries')
      .select('id,work_date,clock_in_at,clock_out_at,lunch_start_at,lunch_end_at,site_id,hours_worked,status,auto_clocked_out')
      .eq('apprentice_id', apprentice.id).not('clock_in_at', 'is', null)
      .lte('work_date', workDate)
      .order('work_date', { ascending: false }).order('clock_in_at', { ascending: false }).limit(7);
    if (shiftError) return NextResponse.json({ error: 'Shift history unavailable' }, { status: 503 });
    recentShifts = shifts || [];
    const shift = shifts?.find(row => row.work_date === workDate);
    completedToday = Boolean(shift?.clock_out_at);
    activeShift = completedToday ? null : shift;
  }

  // Course-start alert is informational only: it tells a learner who has not
  // started any lesson in their current course that starting is mandatory.
  // It never gates clock-in, so a failed lookup falls back to no alert
  // instead of taking the whole timeclock context down.
  const courseStartAlert = subject.previewing
    ? null
    : await loadCourseStartAlert(db, subject.userId).catch(() => null);

  return NextResponse.json({
    success: true,
    courseStartAlert,
    apprenticeId: apprentice?.id ?? null,
    userId: subject.userId,
    programId: enrollment?.program_id ?? apprentice?.program_id ?? null,
    programName: program?.name || String(enrollment?.program_slug || '').replace(/-/g, ' '),
    partnerId: apprenticeSiteScopeId,
    defaultSiteId: allowedSites[0]?.id ?? null,
    allowedSites,
    hoursCompleted,
    recordedOjlHours,
    transferHoursCredited: roundHours(transferHours),
    hoursRequired: getApprenticeshipRequiredHours(enrollment?.program_slug ?? null) ?? 0,
    recentShifts,
    activeShift: activeShift
      ? {
          entryId: activeShift.id,
          clockInAt: activeShift.clock_in_at,
          lunchStartAt: activeShift.lunch_start_at,
          lunchEndAt: activeShift.lunch_end_at,
          siteId: activeShift.site_id,
        }
      : null,
    weeklyOjlHours: Math.round(weeklyOjlHours * 100) / 100,
    weeklyTheoryRecordedHours: Math.round(weeklyTheoryRecordedHours * 100) / 100,
    weeklyTheoryVerifiedHours: Math.round(weeklyTheoryVerifiedHours * 100) / 100,
    weeklyOjlMaxHours: APPRENTICE_TIME_POLICY.weeklyOjlMaxHours,
    weeklyTheoryTargetHours: APPRENTICE_TIME_POLICY.weeklyTheoryTargetHours,
    weeklyTheoryMaxHours: APPRENTICE_TIME_POLICY.weeklyTheoryMaxHours,
    weeklyCombinedMaxHours: APPRENTICE_TIME_POLICY.weeklyCombinedMaxHours,
    outsideGeofenceGraceMinutes: APPRENTICE_TIME_POLICY.outsideGeofenceGraceMinutes,
    canClock: Boolean(enrollment && apprentice && allowedSites.length && !subject.previewing && !completedToday && weeklyOjlHours < APPRENTICE_TIME_POLICY.weeklyOjlMaxHours),
    identityVerification: identity,
    previewing: subject.previewing,
    configurationMessage: !apprentice
      ? 'Apprentice record is not configured.'
      : !allowedSites.length
        ? 'Host Shop geofence coordinates must be verified before clock-in is enabled.'
      : completedToday
          ? 'Today’s shift is already complete.'
        : !enrollment
          ? 'An active apprenticeship enrollment is required to start a shift.'
        : subject.previewing
          ? 'Admin preview is read-only. The learner can clock in from their own account at the verified Host Shop.'
          : weeklyOjlHours >= APPRENTICE_TIME_POLICY.weeklyOjlMaxHours
            ? `The ${APPRENTICE_TIME_POLICY.weeklyOjlMaxHours}-hour weekly OJL limit has been reached.`
          : null,
  });
}

export const GET = withApiAudit('/api/timeclock/context', _GET);
