import { requireAdminClient } from '@/lib/supabase/admin';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { buildDefaultSiteConfig, mergeSiteConfig } from '@/lib/tenant/default-site-config';
import { runPublishQa } from '@/lib/website-builder/publish-qa';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ websiteId: string }> }) {
  const { websiteId } = await params;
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
  if (!user?.id) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const access = await getWebsiteBuilderAccess(user.id, supabase);
  if (!access.allowed) return NextResponse.json({ error: 'Website Builder subscription or active trial required', reason: access.reason, upgradeUrl: access.upgradeUrl }, { status: 403 });

  // Server-owned roles and exact organization membership remain mandatory.
  const admin = await requireAdminClient();
  const { data: site, error } = await admin.from('user_websites').select('id, user_id, site_name, site_config').eq('id', websiteId).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!site || !(await canManageHostedWebsite(admin, websiteId, user.id))) return NextResponse.json({ error: 'Website not found' }, { status: 404 });

  const base = buildDefaultSiteConfig({ organizationName: site.site_name || 'My Website' });
  const config = site.site_config && typeof site.site_config === 'object' ? mergeSiteConfig(base, site.site_config as Partial<TenantSiteConfig>) : base;
  // The QA endpoint reports the publish verdict, not a weaker draft verdict:
  // premium is the sole standard (the publish route stamps it on save), and
  // the full hardened gate is what publish will do — picture cures included
  // (owner correction, Dec 25, 2026) — so the editor shows the same verdict
  // and the same correction records instead of a green light that publish
  // then contradicts. The cured working copy itself is not returned here:
  // nothing is saved from this endpoint; the corrections list is the record
  // of what publish will apply.
  config.meta = { ...config.meta, designQuality: 'premium' };
  const { config: _curedConfig, ...verdict } = await runPublishQa(config, { websiteId, ownerUserId: site.user_id || undefined });
  return NextResponse.json(verdict);
}
