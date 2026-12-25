import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getInvictaPluginStates } from '@/lib/invicta/plugins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/apps/invicta/plugins
 *
 * The Invicta plugin catalog with the signed-in customer's state on
 * every entry. Reading the catalog is never plan-gated — Elizabeth's
 * rule: the list itself shows a basic-plan customer what upgrading
 * gets. Only the doors (trial / use / subscribe) are gated, and those
 * gates are enforced server-side in lib/invicta/plugins.ts, never by
 * hiding entries here. Everything is scoped to the session user.
 */
export async function GET() {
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

  const db = await requireAdminClient();
  const { customer, plugins } = await getInvictaPluginStates(db, supabase, user.id);

  return NextResponse.json({
    customerTier: customer.tier,
    customerPlanSlug: customer.planSlug,
    planUrl: '/store/apps/invicta',
    plugins: plugins.map((entry) => ({
      slug: entry.plugin.slug,
      name: entry.plugin.name,
      blurb: entry.plugin.blurb,
      availability: entry.plugin.availability,
      requiredTier: entry.requiredTier,
      requiredPlanName: entry.requiredPlanName,
      unlocked: entry.unlocked,
      trialAllowanceCredits: entry.plugin.trialAllowanceCredits,
      primaryAction: entry.plugin.primaryAction,
      productHref: entry.plugin.productHref,
      appHref: entry.plugin.appHref,
      trial: entry.trial
        ? {
            status: entry.trial.status,
            allowanceCredits: entry.trial.allowanceCredits,
            usedCredits: entry.trial.usedCredits,
            remainingCredits: entry.trial.remainingCredits,
            trialEndsAt: entry.trial.trialEndsAt,
          }
        : null,
    })),
  });
}
