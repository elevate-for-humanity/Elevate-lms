import { NextRequest, NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { requireFeatureForAuth } from '@/lib/platform/require-feature-for-auth';
import { FEATURES } from '@/lib/platform/feature-catalog';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { consumeWebsiteBuilderCredits } from '@/lib/apps/website-builder-trial';
import { importSiteToDraft } from '@/lib/website-builder/site-import-persist';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Preservation import: POST { url } crawls the source site page by page
 * (lib/website-builder/site-import) and commits a real draft — one builder
 * page per source page — through commit_website_builder_draft. Unlike the
 * older /import preview route, nothing is AI-rewritten and no page is
 * collapsed into a homepage config. This is the endpoint the import
 * page's "Keep structure" (preserve) mode creates the draft through.
 */
async function _POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      { error: 'AUTH_PROVIDER_UNAVAILABLE', message: 'Authentication verification is temporarily unavailable. Retry shortly.' },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (verifiedSession.status !== 'authenticated' || !user?.id || user.id === 'service-role') {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const access = await getWebsiteBuilderAccess(user.id, supabase);
  const individuallyAllowed = access.allowed
    && (access.isAdmin || access.status === 'trial' || ['professional', 'enterprise'].includes(access.plan || ''));
  if (!individuallyAllowed) {
    const organizationAccess = await requireFeatureForAuth(request, FEATURES.WEBSITE_IMPORT);
    if (organizationAccess instanceof NextResponse || organizationAccess.userId !== user.id) {
      return NextResponse.json(
        {
          error: 'Website import requires an active Website Builder trial, Professional/Enterprise plan, or Website Import entitlement.',
          upgradeUrl: '/store/apps/website-builder',
          feature: FEATURES.WEBSITE_IMPORT,
        },
        { status: 403 },
      );
    }
  }

  try {
    const body = await request.json().catch(() => ({}));
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!url) return NextResponse.json({ error: 'A website URL is required' }, { status: 400 });

    if (individuallyAllowed && access.status === 'trial' && !access.isAdmin) {
      const credits = await consumeWebsiteBuilderCredits(supabase, user.id, 'initial_site_generation');
      if (!credits.allowed) {
        return NextResponse.json(
          { error: credits.error || 'Trial credits are insufficient for website import', balance: credits.balance, upgradeUrl: credits.upgradeUrl },
          { status: 402 },
        );
      }
    }

    const admin = await requireAdminClient();
    const result = await importSiteToDraft(admin, {
      userId: user.id,
      startUrl: url,
      plan: access.plan || 'starter',
    });
    return NextResponse.json({
      success: true,
      website: result.website,
      siteName: result.siteName,
      sourceUrl: result.sourceUrl,
      pageCount: result.pages.length,
      pages: result.pages,
      discoveredUrlCount: result.discoveredUrlCount,
      discoveryTruncated: result.discoveryTruncated,
      rehostedImages: result.rehostedImages,
      skippedImages: result.skippedImages,
    }, { status: 201 });
  } catch (error) {
    logger.warn('[website-builder-import-site] import failed', { error: String(error) });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to import website' },
      { status: 400 },
    );
  }
}

export const POST = withApiAudit('/api/apps/website-builder/import-site', _POST);
