// pre-auth-registry: exempt - staff portal auth is required before user_skills writes and user_id comes from the authenticated session.
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { isStaffPortalApiAuth, requireStaffPortalApi } from '@/lib/api/staff-portal-guard';
import { publicUrl } from '@/lib/routing/public-origin';
import { siteUrls } from '@/lib/utils/site-urls';
export const runtime = 'nodejs';

export const dynamic = 'force-dynamic';

async function _POST(req: NextRequest, { params }: { params: Promise<{ skillId: string }> }) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;
  const auth = await requireStaffPortalApi();
  if (!isStaffPortalApiAuth(auth)) return auth;

  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Admin client failed to initialize' }, { status: 500 });

  const { skillId } = await params;
  // user_skills has no unique constraint on (user_id, skill_name) — its
  // only constraint is the id primary key — so the previous
  // upsert(onConflict: 'user_id,skill_name') failed on every call and
  // "Mark Done" never recorded anything (the error was also swallowed).
  // Select-then-write instead, and surface failures.
  const { data: existing, error: lookupError } = await db
    .from('user_skills')
    .select('id')
    .eq('user_id', auth.userId)
    .eq('skill_name', skillId)
    .maybeSingle();
  if (lookupError) {
    return NextResponse.json({ error: 'Failed to record skill' }, { status: 500 });
  }

  const values = {
    proficiency: 3,
    proficiency_level: 'competent',
    verified: false,
    updated_at: new Date().toISOString(),
  };
  const { error: writeError } = existing?.id
    ? await db.from('user_skills').update(values).eq('id', existing.id)
    : await db
        .from('user_skills')
        .insert({ user_id: auth.userId, skill_name: skillId, ...values });
  if (writeError) {
    return NextResponse.json({ error: 'Failed to record skill' }, { status: 500 });
  }

  return NextResponse.redirect(publicUrl(req, '/staff-portal/skills', siteUrls.admin));
}

export const POST = withApiAudit('/api/staff/skills/[skillId]/complete', _POST);
