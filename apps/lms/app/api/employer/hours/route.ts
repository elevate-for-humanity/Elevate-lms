import { getEmployerRecord } from '@/lib/employer/employer-context';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { toErrorMessage } from '@/lib/safe';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _GET(request: Request) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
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

    // Get user profile and check role
    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile || !['employer', 'admin', 'super_admin', 'sponsor'].includes(profile.role)) {
      return NextResponse.json(
        { error: 'Forbidden - requires employer/admin/sponsor role' },
        { status: 403 },
      );
    }

    const isAdmin = ['admin', 'super_admin'].includes(profile.role);

    if (!isAdmin) {
      const employer = await getEmployerRecord(supabase, user.id);
      if (!employer) {
        return NextResponse.json({ error: 'Employer account is not connected' }, { status: 403 });
      }

      // Employer scope comes ONLY from employer-side relationships:
      // apprentices.employer_id (the apprentice's employer link) and
      // job_placements (employer placements). An employer and a host shop
      // are two different things — host-shop linkage
      // (apprentice_placements.shop_id, apprentices.host_shop_id) is never
      // used to scope an employer view. The guarded SECURITY DEFINER reader
      // enforces the same scope in the database and joins the profile
      // name/email the session client cannot read for other people.
      // Employers review hours here; approving them is the host shop's job
      // and no employer write path exists in this route.
      const { data: rows, error: reviewError } = await supabase.rpc('employer_hours_review', {
        p_employer_id: employer.id,
        p_status: 'pending',
      });
      if (reviewError) throw reviewError;

      const hours = (rows ?? []).map((h: any) => ({
        id: h.id,
        work_date: h.work_date,
        hours_claimed: h.hours_claimed,
        category: h.category,
        source_type: h.source_type,
        status: h.status,
        notes: h.notes,
        created_at: h.created_at,
        user_id: h.user_id,
        profile: h.user_id
          ? { full_name: h.student_full_name ?? null, email: h.student_email ?? null }
          : null,
      }));

      return NextResponse.json({ hours });
    }

    // Admin path: platform-wide pending queue (unchanged).
    const { data: pendingHours, error: hoursError } = await supabase
      .from('hour_entries')
      .select(
        `
        id,
        work_date,
        hours_claimed,
        category,
        source_type,
        status,
        notes,
        created_at,
        user_id
      `,
      )
      .eq('status', 'pending')
      .order('work_date', { ascending: false });
    if (hoursError) throw hoursError;

    // Enrich with user profile data
    const userIds = [...new Set((pendingHours || []).map((h: any) => h.user_id).filter(Boolean))];
    const profileMap: Record<string, any> = {};
    if (userIds.length > 0) {
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, full_name, email')
        .in('id', userIds);
      for (const p of profiles || []) {
        profileMap[p.id] = p;
      }
    }

    const hours = (pendingHours || []).map((h: any) => ({
      ...h,
      profile: profileMap[h.user_id] || null,
    }));

    return NextResponse.json({ hours });
  } catch (err: any) {
    // Error: $1
    return NextResponse.json(
      { err: toErrorMessage(err) || 'Failed to load hours' },
      { status: 500 },
    );
  }
}
export const GET = withApiAudit('/api/employer/hours', _GET);
