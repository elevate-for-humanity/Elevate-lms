import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';

const ALLOWED_STATUSES = new Set(['new', 'contacted', 'done', 'archived']);

/**
 * Let a site owner move one of their own website's inquiries through its
 * working states (new → contacted → done). Access is exactly
 * canManageHostedWebsite: the site's owner account, a website_collaborators
 * grant for this site, or platform staff for the site's organization.
 * The update is scoped to (lead id AND website id), so a lead from any
 * other website can never be touched through this route.
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      { error: 'Authentication verification is temporarily unavailable. Retry shortly.' },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user?.id) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const websiteId = typeof body.websiteId === 'string' ? body.websiteId : '';
  const leadId = typeof body.leadId === 'string' ? body.leadId : '';
  const status = typeof body.status === 'string' ? body.status.toLowerCase() : '';
  if (!websiteId || !leadId || !ALLOWED_STATUSES.has(status)) {
    return NextResponse.json({ error: 'websiteId, leadId and a valid status are required' }, { status: 400 });
  }

  const admin = await requireAdminClient();
  if (!(await canManageHostedWebsite(admin, websiteId, user.id))) {
    return NextResponse.json({ error: 'Website not found' }, { status: 404 });
  }

  const { data, error } = await admin
    .from('tenant_site_leads')
    .update({ status })
    .eq('id', leadId)
    .eq('website_id', websiteId)
    .select('id, status')
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Inquiry not found' }, { status: 404 });
  return NextResponse.json({ ok: true, lead: data });
}
