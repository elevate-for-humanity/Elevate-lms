import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

function progressFromRow(r: any) {
  const checks = [
    !!r.inquiry_submitted,
    !!r.icc_account_created,
    !!r.workone_appointment_scheduled,
    !!r.told_advisor_efh,
    !!r.advisor_docs_uploaded,
    r.funding_status === 'approved' || r.funding_status === 'denied',
    !!r.efh_onboarding_call_completed,
    !!r.program_start_confirmed,
  ];
  const done = checks.filter(Boolean).length;
  const total = checks.length;
  const percent = Math.round((done / total) * 100);
  return { done, total, percent };
}

async function _GET(req: Request) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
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

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { data: _roleProfile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!_roleProfile || !['admin', 'staff'].includes(_roleProfile.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const adminClient = await requireAdminClient();

  const url = new URL(req.url);
  const q = (url.searchParams.get('q') || '').trim();
  const status = (url.searchParams.get('status') || '').trim();
  const needs = (url.searchParams.get('needs') || '').trim();

  // Get user's organization
  const { data: prof, error: profErr } = await adminClient
    .from('profiles')
    .select('organization_id')
    .eq('id', user.id)
    .maybeSingle();

  if (profErr) return NextResponse.json({ error: 'Operation failed' }, { status: 500 });

  const orgId = prof?.organization_id;
  if (!orgId) return NextResponse.json({ error: 'No active organization found' }, { status: 400 });

  let query = adminClient
    .from('student_next_steps')
    .select(`*, programs!student_next_steps_program_id_fkey ( id, title, slug )`)
    .eq('organization_id', orgId)
    .order('updated_at', { ascending: false });

  if (status) query = query.eq('funding_status', status);

  const { data: rawNextSteps, error } = await query;
  if (error) return NextResponse.json({ error: 'Internal server error' }, { status: 500 });

  // Hydrate profiles separately (user_id has no FK to profiles)
  const nsUserIds = [...new Set((rawNextSteps ?? []).map((r: any) => r.user_id).filter(Boolean))];
  const { data: nsProfiles } = nsUserIds.length
    ? await adminClient.from('profiles').select('id, full_name, email').in('id', nsUserIds)
    : { data: [] };
  const nsProfileMap = Object.fromEntries((nsProfiles ?? []).map((p: any) => [p.id, p]));
  const data = (rawNextSteps ?? []).map((r: any) => ({
    ...r,
    profiles: nsProfileMap[r.user_id] ?? null,
  }));

  let rows = data.map((r: any) => ({
    ...r,
    progress: progressFromRow(r),
    student_name: r.profiles?.full_name || 'Student',
    student_email: r.profiles?.email || '',
    program_name: r.programs?.title || r.programs?.name || '',
    program_slug: r.programs?.slug || '',
  }));

  if (q) {
    const ql = q.toLowerCase();
    rows = rows.filter((r: any) =>
      `${r.student_name} ${r.student_email} ${r.program_name}`.toLowerCase().includes(ql),
    );
  }

  if (needs) {
    rows = rows.filter((r: any) => {
      if (needs === 'appt') return !r.workone_appointment_scheduled;
      if (needs === 'docs') return !r.advisor_docs_uploaded;
      if (needs === 'onboarding') return !r.efh_onboarding_call_completed;
      if (needs === 'start') return !r.program_start_confirmed;
      return true;
    });
  }

  // Summary counts
  const summary = {
    total: rows.length,
    funding_pending: rows.filter((r: any) => r.funding_status === 'pending').length,
    funding_approved: rows.filter((r: any) => r.funding_status === 'approved').length,
    funding_denied: rows.filter((r: any) => r.funding_status === 'denied').length,
    appt_missing: rows.filter((r: any) => !r.workone_appointment_scheduled).length,
    onboarding_missing: rows.filter((r: any) => !r.efh_onboarding_call_completed).length,
    start_missing: rows.filter((r: any) => !r.program_start_confirmed).length,
  };

  return NextResponse.json({ org_id: orgId, summary, rows });
}
export const GET = withApiAudit('/api/admin/next-steps', _GET);
