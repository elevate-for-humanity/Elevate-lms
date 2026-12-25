import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import {
  WEBSITE_BUILDER_PLUGIN_SLUG,
  getInvictaPlugin,
  startWebsiteBuilderPluginTrial,
} from '@/lib/invicta/plugins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/apps/invicta/plugins/[pluginSlug]/trial
 *
 * Open a plugin's free-credit trial. The tier gate is enforced
 * server-side in lib/invicta/plugins.ts against the customer's actual
 * Invicta plan — a basic-plan customer gets PLAN_TIER_REQUIRED here
 * even if a client shows them a button. Only the Website Builder
 * plugin is live; the rest of the catalog answers honestly that it is
 * not open yet.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ pluginSlug: string }> },
) {
  const { pluginSlug } = await params;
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
  if (!user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const plugin = getInvictaPlugin(pluginSlug);
  if (!plugin) {
    return NextResponse.json({ error: 'Unknown plugin' }, { status: 404 });
  }
  if (plugin.availability !== 'live' || pluginSlug !== WEBSITE_BUILDER_PLUGIN_SLUG) {
    return NextResponse.json(
      { error: 'This plugin is not open yet.', code: 'PLUGIN_NOT_LIVE' },
      { status: 409 },
    );
  }

  const db = await requireAdminClient();
  const result = await startWebsiteBuilderPluginTrial(db, supabase, user.id);
  if (!result.ok) {
    const status =
      result.code === 'PLAN_TIER_REQUIRED' ? 403 : result.code === 'ALREADY_SUBSCRIBED' ? 409 : 503;
    return NextResponse.json(
      {
        error: result.message,
        code: result.code,
        ...(result.requiredPlanName ? { requiredPlanName: result.requiredPlanName } : {}),
        ...(result.upgradeUrl ? { upgradeUrl: result.upgradeUrl } : {}),
        ...(result.subscriptionUrl ? { subscriptionUrl: result.subscriptionUrl } : {}),
      },
      { status },
    );
  }

  const entry = result.state;
  return NextResponse.json({
    slug: entry.plugin.slug,
    unlocked: entry.unlocked,
    trial: entry.trial
      ? {
          status: entry.trial.status,
          allowanceCredits: entry.trial.allowanceCredits,
          usedCredits: entry.trial.usedCredits,
          remainingCredits: entry.trial.remainingCredits,
          trialEndsAt: entry.trial.trialEndsAt,
        }
      : null,
  });
}
