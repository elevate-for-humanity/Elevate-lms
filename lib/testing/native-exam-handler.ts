import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requiredSections, reportingPeriod, csvCell } from './native-exam-policy';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function identity() {
  const client = await createClient();
  // Shared session resolution: an expired access token with a valid
  // refresh token authenticates instead of reading as signed out. A
  // temporary verification failure is reported distinctly so callers
  // answer 503 rather than a sign-out-shaped 401.
  const session = await getVerifiedUser(client);
  if (session.status === 'verification_unavailable') return { unavailable: true as const };
  const user = session.user;
  if (session.status !== 'authenticated' || !user) return null;
  const db = await requireAdminClient();
  const { data: profile, error: profileError } = await db
    .from('profiles')
    .select('id,role,tenant_id,is_active,suspended')
    .eq('id', user.id)
    .maybeSingle();
  if (profileError) throw new Error('Account lookup unavailable');
  if (!profile || profile.is_active === false || profile.suspended) return null;
  return { db, user, profile, platformAdmin: ['admin', 'super_admin'].includes(profile.role) };
}
export async function nativeExamPost(request: Request) {
  const limited = await applyRateLimit(request, 'strict');
  if (limited) return limited;
  try {
    const auth = await identity();
    if (auth && 'unavailable' in auth) {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await request.json();
    let response;
    switch (body.action) {
      case 'start': {
        requiredSections(body.examType);
        if (
          !UUID.test(body.sessionId || '') ||
          typeof body.bankVersion !== 'string' ||
          typeof body.address !== 'string' ||
          typeof body.city !== 'string'
        )
          throw new Error('Session, bank version, address and city are required');
        if (!UUID.test(body.siteId || '')) throw new Error('Reviewed site required');
        const prepared = await auth.db.rpc('epa_prepare_session', {
          p_actor: auth.user.id,
          p_session: body.sessionId,
          p_site: body.siteId,
        });
        if (prepared.error) throw new Error(prepared.error.message);
        response = await auth.db.rpc('epa_start_native_exam', {
          p_actor: auth.user.id,
          p_session: body.sessionId,
          p_exam_type: body.examType,
          p_bank_version: body.bankVersion,
          p_candidate_address: body.address,
          p_candidate_city: body.city,
          p_opt_out: body.directoryOptOut !== false,
        });
        break;
      }
      case 'checkpoint':
      case 'submit': {
        if (
          !UUID.test(body.attemptId || '') ||
          !Array.isArray(body.answers) ||
          body.answers.length > 100 ||
          body.answers.some(
            (a: any) => !Number.isInteger(a.position) || !Number.isInteger(a.answer),
          )
        )
          throw new Error('Valid attempt and answer positions required');
        response = await auth.db.rpc(
          body.action === 'checkpoint' ? 'epa_checkpoint_native_exam' : 'epa_submit_native_exam',
          {
            p_actor: auth.user.id,
            p_attempt: body.attemptId,
            p_answers: body.answers,
          },
        );
        break;
      }
      case 'issue': {
        if (!UUID.test(body.attemptId || '')) throw new Error('Attempt required');
        response = await auth.db.rpc('epa_issue_native_certificate', {
          p_actor: auth.user.id,
          p_attempt: body.attemptId,
        });
        break;
      }
      case 'acknowledge': {
        if (!UUID.test(body.attemptId || '') || typeof body.directoryOptOut !== 'boolean')
          throw new Error('Attempt and candidate directory choice required');
        response = await auth.db.rpc('epa_acknowledge_native_exam', {
          p_actor: auth.user.id,
          p_attempt: body.attemptId,
          p_opt_out: body.directoryOptOut,
        });
        break;
      }
      case 'interrupt':
      case 'resolve-interruption': {
        if (!UUID.test(body.attemptId || '') || !body.reason?.trim())
          throw new Error('Attempt and factual reason required');
        response = await auth.db.rpc(
          body.action === 'interrupt' ? 'epa_interrupt_native_exam' : 'epa_resolve_interruption',
          {
            p_actor: auth.user.id,
            p_attempt: body.attemptId,
            p_reason: body.reason,
            ...(body.action === 'resolve-interruption' ? { p_resume: body.resume === true } : {}),
          },
        );
        break;
      }
      case 'configure-site': {
        if (!auth.platformAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        if (body.siteId && !UUID.test(body.siteId)) throw new Error('Valid site required');
        response = await auth.db.rpc('epa_configure_site', {
          p_actor: auth.user.id,
          p_site: body.siteId || null,
          p_name: body.siteName,
          p_address: body.siteAddress,
          p_evidence: body.evidenceKey || null,
          p_ready: body.ready === true,
        });
        break;
      }
      case 'import-bank': {
        if (!auth.platformAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        response = await auth.db.rpc('epa_receive_question_bank', {
          p_actor: auth.user.id,
          p_version: body.bankVersion,
          p_manifest: body.manifest,
          p_questions: body.questions,
        });
        break;
      }
      case 'review-bank': {
        if (!auth.platformAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        response = await auth.db.rpc('epa_review_question_bank', {
          p_actor: auth.user.id,
          p_version: body.bankVersion,
          p_evidence: body.evidenceKey,
          p_activate: body.activate === true,
        });
        break;
      }
      case 'finalize-expired': {
        if (!auth.platformAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        response = await auth.db.rpc('epa_finalize_expired', { p_actor: auth.user.id });
        break;
      }
      case 'record-delivery': {
        if (!auth.platformAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        if (!UUID.test(body.attemptId || '')) throw new Error('Attempt required');
        response = await auth.db.rpc('epa_record_delivery', {
          p_actor: auth.user.id,
          p_attempt: body.attemptId,
          p_kind: body.kind,
          p_evidence: body.evidenceKey,
          p_delivered_at: body.deliveredAt,
          p_reason: body.reason || null,
        });
        break;
      }
      case 'register-proctor': {
        if (!auth.platformAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        const { data: proctor, error } = await auth.db
          .from('profiles')
          .select('id')
          .eq(
            'email',
            String(body.userEmail || '')
              .trim()
              .toLowerCase(),
          )
          .maybeSingle();
        if (error || !proctor || !UUID.test(body.siteId || ''))
          throw new Error('Existing proctor account and reviewed site required');
        if (body.status === 'suspended') {
          response = await auth.db.rpc('epa_suspend_proctor', { p_actor: auth.user.id, p_user: proctor.id,
            p_site: body.siteId, p_evidence: body.conflictEvidenceKey });
          break;
        }
        response = await auth.db.rpc('epa_register_proctor', {
          p_actor: auth.user.id,
          p_user: proctor.id,
          p_site: body.siteId,
          p_training: body.trainingEvidenceKey || null,
          p_conflict: body.conflictEvidenceKey || null,
          p_active: body.status === 'active',
        });
        break;
      }
      default:
        throw new Error('Unknown exam action');
    }
    if (response.error)
      return NextResponse.json({ error: response.error.message }, { status: 409 });
    return NextResponse.json({ data: response.data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Exam operation failed' },
      { status: 400 },
    );
  }
}
export async function nativeExamGet(request: Request) {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;
  const auth = await identity();
  if (auth && 'unavailable' in auth) {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const id = params.get('attemptId');
  if (id) {
    if (!UUID.test(id))
      return NextResponse.json({ error: 'Valid attempt required' }, { status: 400 });
    const { data, error } = await auth.db.rpc('epa_native_exam_payload', {
      p_actor: auth.user.id,
      p_attempt: id,
    });
    return NextResponse.json(error ? { error: 'Exam unavailable' } : { data }, {
      status: error ? 403 : 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  if (!auth.platformAdmin && !['proctor', 'test_admin', 'staff'].includes(auth.profile.role))
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  if (params.get('report') === 'epa') {
    if (!auth.platformAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    let period;
    try {
      period = reportingPeriod(Number(params.get('year')), Number(params.get('half')));
    } catch {
      return NextResponse.json({ error: 'Valid year and half required' }, { status: 400 });
    }
    const { data: report, error: reportError } = await auth.db.rpc('epa_native_activity_report', {
      p_start: period.start,
      p_end: period.end,
    });
    if (reportError)
      return NextResponse.json({ error: 'Complete report could not load' }, { status: 503 });
    const header = [
      'Exam Type',
      'Attempts',
      'Passed',
      'Failed',
      'Pass Rate (%)',
      'Fail Rate (%)',
      'Certificates Issued',
      'Incomplete',
    ];
    const lines = (report || []).map((row: any) => [
      row.exam_type,
      row.attempts,
      row.passed,
      row.failed,
      row.pass_rate,
      row.fail_rate,
      row.certified,
      row.incomplete,
    ]);
    return new Response([header, ...lines].map((row) => row.map(csvCell).join(',')).join('\r\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="epa-six-month-report.csv"',
        'Cache-Control': 'no-store',
      },
    });
  }
  if (params.get('report') === 'records') {
    if (!auth.platformAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const rows: any[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data: batch, error } = await auth.db
        .from('epa_native_attempts')
        .select(
          'id,session_id,candidate_name,candidate_address,candidate_city,issuer_name,issuer_address,site_name,site_address,exam_type,bank_version,started_at,submitted_at,section_results,passed,certificate_number,certificate_issued_at,due_at',
        )
        .order('started_at')
        .order('id')
        .range(offset, offset + 499);
      if (error)
        return NextResponse.json(
          { error: 'Complete permanent record export unavailable' },
          { status: 503 },
        );
      rows.push(...(batch || []));
      if (!batch || batch.length < 500) break;
    }
    const header = [
      'Attempt',
      'Session',
      'Candidate',
      'Mailing Address',
      'City',
      'Program',
      'Program Address',
      'Site',
      'Site Address',
      'Exam Type',
      'Bank Version',
      'Test Date',
      'Submitted',
      'Section Scores',
      'Passed',
      'Credential',
      'Issued',
      'Delivery Due',
    ];
    const values = rows.map((r) => [
      r.id,
      r.session_id,
      r.candidate_name,
      r.candidate_address,
      r.candidate_city,
      r.issuer_name,
      r.issuer_address,
      r.site_name,
      r.site_address,
      r.exam_type,
      r.bank_version,
      r.started_at,
      r.submitted_at,
      JSON.stringify(r.section_results),
      r.passed,
      r.certificate_number,
      r.certificate_issued_at,
      r.due_at,
    ]);
    return new Response([header, ...values].map((row) => row.map(csvCell).join(',')).join('\r\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="epa-permanent-records.csv"',
        'Cache-Control': 'private, no-store',
      },
    });
  }
  const { data, error } = await auth.db.rpc('epa_native_readiness');
  if (error)
    return NextResponse.json({ error: 'Certification readiness unavailable' }, { status: 503 });
  const page = Math.max(1, Math.min(100000, Number.parseInt(params.get('page') || '1', 10) || 1));
  let attemptsQuery = auth.db
    .from('epa_native_attempts')
    .select(
      'id,session_id,candidate_name,exam_type,submitted_at,passed,certificate_number,due_at,interrupted_at,epa_delivery_records(kind,delivered_at)',
    )
    .order('started_at', { ascending: false })
    .order('id')
    .range((page - 1) * 100, page * 100);
  if (!auth.platformAdmin) {
    const ids = (data.proctors || [])
      .filter((p: any) => p.user_id === auth.user.id)
      .map((p: any) => p.id);
    attemptsQuery = attemptsQuery.in('proctor_registration_id', ids);
    data.proctors = (data.proctors || []).filter((p: any) => p.user_id === auth.user.id);
  }
  const { data: attempts, error: attemptsError } = await attemptsQuery;
  if (attemptsError)
    return NextResponse.json({ error: 'Exam attempts unavailable' }, { status: 503 });
  let sessionsQuery = auth.db
    .from('exam_sessions')
    .select('id,student_name,proctor_name')
    .eq('status', 'checked_in')
    .order('created_at', { ascending: false })
    .limit(100);
  if (!auth.platformAdmin) sessionsQuery = sessionsQuery.eq('proctor_id', auth.user.id);
  const { data: sessions, error: sessionsError } = await sessionsQuery;
  if (sessionsError)
    return NextResponse.json({ error: 'Checked-in candidates unavailable' }, { status: 503 });
  return NextResponse.json(
    {
      data: {
        ...data,
        attempts: attempts?.slice(0, 100),
        page,
        hasMore: attempts?.length === 101,
        sessions,
        canManage: auth.platformAdmin,
      },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
