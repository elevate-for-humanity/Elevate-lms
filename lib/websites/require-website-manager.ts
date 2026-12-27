import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';

/**
 * Shared gate for the tenant owner routes (contacts, lead status, …).
 * Access is exactly canManageHostedWebsite: the site's owner account, a
 * website_collaborators grant for this site, or platform staff for the
 * site's organization. Callers scope every query to the one website id
 * checked here, so rows belonging to any other website are unreachable.
 * Returns either the service-role client to query with, or the response
 * to send back.
 */
export async function requireWebsiteManager(
  websiteId: string,
): Promise<{ admin: SupabaseClient<any> } | { error: NextResponse }> {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return {
      error: NextResponse.json(
        { error: 'Authentication verification is temporarily unavailable. Retry shortly.' },
        { status: 503, headers: { 'Retry-After': '30' } },
      ),
    };
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) };
  }
  const admin = await requireAdminClient();
  if (!(await canManageHostedWebsite(admin, websiteId, user.id))) {
    return { error: NextResponse.json({ error: 'Website not found' }, { status: 404 }) };
  }
  return { admin };
}
