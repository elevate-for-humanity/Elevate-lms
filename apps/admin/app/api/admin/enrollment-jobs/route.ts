import { NextResponse } from 'next/server';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';

import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

/**
 * Admin API for Enrollment Jobs
 *
 * GET - List failed/retrying jobs for staff visibility
 * POST - Manually trigger orchestrator or retry failed job
 */

async function _GET(req: Request) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;
  const supabase = await createClient();

  // Verify staff role
  const verifiedSession2 = await getVerifiedUser(supabase);
  if (verifiedSession2.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession2.user;
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !['admin', 'staff'].includes(profile.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Get failed and retrying jobs
  const { data: jobs, error } = await supabase
    .from('enrollment_jobs')
    .select(
      `
      *,
      program_enrollments (
        id,
        program_id,
        student_id,
        status,
        profiles (
          email,
          first_name,
          last_name
        )
      )
    `,
    )
    .in('status', ['failed', 'retrying'])
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  return NextResponse.json({ jobs });
}

async function _POST(req: Request) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();

  // Verify staff role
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

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !['admin', 'staff'].includes(profile.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json();
  const { action, job_id } = body;

  if (action === 'retry' && job_id) {
    // Reset failed job to retry
    const { error } = await supabase
      .from('enrollment_jobs')
      .update({
        status: 'pending',
        attempt_count: 0,
        last_error: null,
        scheduled_for: new Date().toISOString(),
      })
      .eq('id', job_id)
      .eq('status', 'failed');

    if (error) {
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }

    await logAdminAudit({
      action: AdminAction.ENROLLMENT_JOB_UPDATED,
      actorId: user.id,
      entityType: 'enrollment_jobs',
      entityId: job_id,
      metadata: { retry: true },
      req,
    });

    return NextResponse.json({ success: true, message: 'Job reset for retry' });
  }

  if (action === 'trigger_orchestrator') {
    // Trigger orchestrator edge function
    const { data, error }: any = await supabase.functions.invoke('enrollment-orchestrator');

    if (error) {
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }

    return NextResponse.json({ success: true, result: data });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
export const GET = withApiAudit('/api/admin/enrollment-jobs', _GET);
export const POST = withApiAudit('/api/admin/enrollment-jobs', _POST);
