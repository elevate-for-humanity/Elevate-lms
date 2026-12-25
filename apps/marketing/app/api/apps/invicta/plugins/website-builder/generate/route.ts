import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { hydrateProcessEnv } from '@/lib/secrets';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { consumeWebsiteBuilderCredits } from '@/lib/apps/website-builder-trial';
import { isUntouchedProvisionedWebsite } from '@/lib/website-builder/draft-authorship';
import {
  WEBSITE_BUILDER_PLUGIN_SLUG,
  authorizeWebsiteBuilderPluginGeneration,
  getInvictaPlugin,
} from '@/lib/invicta/plugins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const PLAN_SITE_LIMITS: Record<string, number | null> = { starter: 1, professional: 3, enterprise: null };

function safeString(value: unknown, fallback = '', max = 1600): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : fallback;
}

/**
 * POST /api/apps/invicta/plugins/website-builder/generate
 *
 * The Website Builder plugin's one in-app action: generate a website
 * from the customer's own brief, charged against the plugin trial
 * allowance. The plugin gate (lib/invicta/plugins.ts) runs first —
 * Invicta tier, started trial, allowance remaining — then the request
 * enters the builder's OWN durable generation machinery unchanged: a
 * website_generation_jobs row the existing jobs route advances, with
 * the debit taken atomically by the builder's commit at completion.
 * No credits move in this route, and the customer's paid Invicta
 * balance is never touched by plugin use.
 */
export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  await hydrateProcessEnv();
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

  const plugin = getInvictaPlugin(WEBSITE_BUILDER_PLUGIN_SLUG);
  if (!plugin) return NextResponse.json({ error: 'Unknown plugin' }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const businessName = safeString(body.businessName, '', 120);
  const brief = safeString(body.brief, '', 12000);
  if (!businessName || brief.length < 40) {
    return NextResponse.json(
      { error: 'Provide your business name and a description of at least 40 characters.' },
      { status: 400 },
    );
  }

  const db = await requireAdminClient();
  const gate = await authorizeWebsiteBuilderPluginGeneration(db, supabase, user.id);
  if (!gate.ok) {
    return NextResponse.json(
      {
        error: gate.message,
        code: gate.code,
        ...(gate.upgradeUrl ? { upgradeUrl: gate.upgradeUrl } : {}),
        ...(gate.subscriptionUrl ? { subscriptionUrl: gate.subscriptionUrl } : {}),
      },
      { status: gate.httpStatus },
    );
  }

  const [access, sitesResult] = await Promise.all([
    getWebsiteBuilderAccess(user.id, supabase),
    supabase
      .from('user_websites')
      .select('id, site_name, site_config, organization_id, subdomain, is_published, updated_at')
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false }),
  ]);
  if (sitesResult.error) {
    return NextResponse.json(
      { error: 'Could not load your existing websites. No website was created.' },
      { status: 503 },
    );
  }
  if (!access.allowed) {
    return NextResponse.json(
      {
        error: 'Your Website Builder trial is not active. Continue with the full Website Builder subscription.',
        code: 'TRIAL_ENDED',
        subscriptionUrl: plugin.productHref,
      },
      { status: 402 },
    );
  }

  const ownedSites = sitesResult.data;
  const reusable = (ownedSites || []).find(isUntouchedProvisionedWebsite);
  const completedCount = (ownedSites || []).filter((site) => !isUntouchedProvisionedWebsite(site)).length;
  const plan = access.plan || 'starter';
  const limit = Object.hasOwn(PLAN_SITE_LIMITS, plan) ? PLAN_SITE_LIMITS[plan] : 1;
  if (!reusable && limit !== null && completedCount >= limit) {
    return NextResponse.json(
      {
        error: `Your trial includes ${limit} website. Continue in the full Website Builder to build more — this website is already in your workspace there.`,
        code: 'TRIAL_SITE_LIMIT',
        subscriptionUrl: plugin.productHref,
      },
      { status: 409 },
    );
  }

  // Balance preflight only — the debit is taken atomically by the
  // builder's commit when the generation completes, exactly as in the
  // builder's own ai-generate route.
  const credit = await consumeWebsiteBuilderCredits(supabase, user.id, 'initial_site_generation', {
    deferDebitUntilCommit: true,
  });
  if (!credit.allowed) {
    return NextResponse.json(
      {
        error: credit.error || 'Not enough Website Builder trial credits',
        code: 'TRIAL_ALLOWANCE_EXHAUSTED',
        creditsRemaining: credit.balance,
        subscriptionUrl: plugin.productHref,
      },
      { status: 402 },
    );
  }

  const { data: job, error: jobError } = await db
    .from('website_generation_jobs')
    .insert({
      user_id: user.id,
      status: 'queued',
      phase: 'queued',
      request_body: { businessName, brief },
      context: {
        reusableWebsiteId: reusable?.id || null,
        plan: Object.hasOwn(PLAN_SITE_LIMITS, plan) ? plan : 'starter',
        isTrial: credit.isTrial,
        source: 'invicta_plugin',
        pluginSlug: plugin.slug,
      },
    })
    .select('id')
    .single();
  if (jobError || !job) {
    return NextResponse.json(
      { error: 'Could not start the generation job. No credits were charged.', retryable: true },
      { status: 503 },
    );
  }

  return NextResponse.json(
    {
      jobId: job.id,
      status: 'queued',
      statusUrl: `/api/apps/website-builder/ai-generate/jobs/${job.id}`,
      trialCreditsRemaining: gate.state.trial?.remainingCredits ?? null,
    },
    { status: 202 },
  );
}
