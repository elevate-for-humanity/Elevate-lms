import { NextResponse } from 'next/server';
import { ApplicationCreateSchema } from '@/lib/validators/course';
import { createApplication, listApplications } from '@/lib/db/courses';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { isAllowedIntakeEmail } from '@/lib/admissions/fixture-email';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function requireAdmin() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return { error: 'AUTH_PROVIDER_UNAVAILABLE' as const, status: 503 as const };
  }
  const user = verifiedSession.user;

  if (!user) return { error: 'Unauthorized' as const, status: 401 as const };

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !['admin', 'super_admin', 'staff', 'org_admin'].includes(profile.role)) {
    return { error: 'Forbidden' as const, status: 403 as const };
  }

  return { user, profile, supabase };
}

async function handleGet(request: Request) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await requireAdmin();
  if ('error' in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const programId = searchParams.get('program_id') || undefined;
    const data = await listApplications({ status, programId });
    return NextResponse.json({ data }, { status: 200 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

async function handlePost(request: Request) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await requireAdmin();
  if ('error' in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = ApplicationCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    if (!isAllowedIntakeEmail(parsed.data.email, request.url)) {
      return NextResponse.json({ error: 'Invalid applicant email' }, { status: 400 });
    }
    const data = await createApplication(parsed.data);

    await auth.supabase.from('audit_logs').insert({
      actor_id: auth.user.id,
      actor_role: auth.profile.role,
      action: 'create',
      resource_type: 'application',
      resource_id: data.id,
      after_state: data,
    });

    return NextResponse.json({ data }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export const GET = withApiAudit('/api/admin/applications', handleGet);
export const POST = withApiAudit('/api/admin/applications', handlePost);
