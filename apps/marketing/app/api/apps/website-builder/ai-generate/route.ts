import { generationResponse } from '@/lib/website-builder/generation-response';
import { isUntouchedProvisionedWebsite } from '@/lib/website-builder/draft-authorship';
import { validateFooterPresentationFields, suppliedFooterSocialLinks, suppliedFooterLogo } from '@/lib/tenant/footer-presentation';
import { validateFooterContactFields, suppliedWebsiteContact } from '@/lib/tenant/footer-contact';
import { requireAdminClient } from '@/lib/supabase/admin';
import { commitWebsiteDraft } from '@/lib/apps/website-builder-draft-commit';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { generateSiteChunked } from '@/lib/website-builder/chunked-site-generation';
import { hydrateProcessEnv } from '@/lib/secrets';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import { ensureComposableSiteConfig, sanitizePages } from '@/lib/tenant/site-composition';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';
import { validateSiteConfig, validateHeroBackdropFields } from '@/lib/tenant/site-validation';
import { consumeWebsiteBuilderCredits } from '@/lib/apps/website-builder-trial';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { logger } from '@/lib/logger';
import { missingRequiredWebsiteAnswers, type WebsiteInterviewAnswers } from '@/lib/website-builder/interview';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { applyWebsiteDesign, interviewWebsiteDesign, readWebsiteDesign, websiteCatalog } from '@/lib/website-builder/design-choices';
import { buildLicensedAssetProjectPolicy } from '@/lib/media/licensed-asset-policy';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { resolveBrandKit, runAssetEngine } from '@/lib/website-builder/asset-engine';
import { createAssetEngineDeps } from '@/lib/website-builder/asset-engine/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const PLAN_SITE_LIMITS: Record<string, number | null> = { starter: 1, professional: 3, enterprise: null };

function safeString(value: unknown, fallback = '', max = 1600): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : fallback;
}

async function _POST(request: NextRequest, signal: AbortSignal) {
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

  // Owned sites are read through the admin client, scoped to the
  // verified session's user id: the privileged-session (AAL2) RLS
  // policy on user_websites hides a customer's own rows from the
  // session client for ordinary sessions, which made generation
  // targets invisible to this route (a bound draft read as "changed"
  // and an existing reusable draft read as none). The sites route
  // already reads owned sites this way after session verification.
  const adminForReads = await requireAdminClient();
  const [access, sitesResult] = await Promise.all([
    getWebsiteBuilderAccess(user.id, supabase),
    adminForReads.from('user_websites').select('id, site_name, site_config, organization_id, subdomain, is_published, updated_at').eq('user_id', user.id).order('updated_at', { ascending: false }),
  ]);
  if (sitesResult.error) return NextResponse.json({ error: 'Could not load your existing websites. No new website was created.' }, { status: 503 });
  const ownedSites = sitesResult.data;

  if (!access.allowed) {
    return NextResponse.json(
      {
        error: 'Website Builder subscription or active trial required',
        reason: access.reason,
        upgradeUrl: access.upgradeUrl || '/store/apps/website-builder',
      },
      { status: 403 },
    );
  }

  const reusable = (ownedSites || []).find(isUntouchedProvisionedWebsite);
  const completedCount = (ownedSites || []).filter((site) => !isUntouchedProvisionedWebsite(site)).length;
  const plan = access.plan || 'starter';
  const limit = Object.hasOwn(PLAN_SITE_LIMITS, plan) ? PLAN_SITE_LIMITS[plan] : 1;
  if (!reusable && limit !== null && completedCount >= limit) return NextResponse.json({ error: `${plan} plan allows ${limit} website${limit === 1 ? '' : 's'}`, upgradeUrl: '/store/apps/website-builder' }, { status: 409 });

  const body = await request.json().catch(() => ({}));
  const rawAnswers = body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers)
    ? body.answers as Record<string, unknown>
    : body as Record<string, unknown>;
  const answers: WebsiteInterviewAnswers = Object.fromEntries(
    Object.entries(rawAnswers).map(([key, value]) => [key, safeString(value, '', 3000)]),
  );
  const briefMode = typeof body.brief === 'string';
  const allowedDesigns = ['executive', 'modern', 'creative', 'minimal', 'retail', 'botanical'] as const;
  const designDirection = typeof body.designDirection === 'string' && allowedDesigns.some(item => item === body.designDirection) ? body.designDirection : null;
  if (briefMode) {
    const brief = safeString(body.brief, '', 12000);
    const name = safeString(body.businessName, '', 120);
    if (!name || brief.length < 40 || body.brief.length > 12000) {
      return NextResponse.json({ error: 'Provide a business name and a description between 40 and 12,000 characters.' }, { status: 400 });
    }
    // A single customer-authored brief is an alternative input, not invented interview answers.
    for (const key of Object.keys(answers)) delete answers[key];
    answers.businessName = name;
    answers.siteOwnerType = 'business';
    answers.brief = brief;
  }
  const designPreferences = body.designPreferences ? readWebsiteDesign(body.designPreferences) : briefMode ? readWebsiteDesign({ template: designDirection }) : interviewWebsiteDesign(answers);
  const missing = briefMode ? [] : missingRequiredWebsiteAnswers(answers);
  if (missing.length) {
    return NextResponse.json({ error: 'Complete the required PARIS interview questions before generation.', missing }, { status: 400 });
  }
  const businessName = safeString(answers.businessName, '', 120);
  const siteOwnerType = answers.siteOwnerType === 'individual' ? 'individual' : 'business or organization';
  const industry = safeString(answers.industry, '', 500);
  const contactEmail = safeString(user.email, '', 240);
  const structuredBrief = JSON.stringify({ websiteFor: siteOwnerType, ...answers, designPreferences, ...(designDirection ? { designDirection } : {}) }, null, 2).slice(0, 24000);

  // Brand kit, required (builder asset engine, Dec 25, 2026): no build
  // starts without the business's own brand kit in force. An explicit
  // kit, the branding of the site being regenerated, or a deliberate
  // design choice supplies it; anything else is the build asking for
  // the brand — never a silent default palette. Resolved before any
  // credit moves, so a kit-less request is never charged.
  const kitResolution = resolveBrandKit({
    businessName,
    explicitKit: body.brandKit,
    answers,
    designChosen: Boolean(body.designPreferences),
    designPreferences,
    designDirection,
    existingConfig: (reusable?.site_config as TenantSiteConfig | null) || null,
  });
  if (!kitResolution.ok) {
    return NextResponse.json(
      {
        error: 'BRAND_KIT_REQUIRED',
        message: 'This build needs your brand before it starts: choose a design direction, or provide your brand colors. The builder never invents a palette for a business.',
        missing: kitResolution.missing,
      },
      { status: 422 },
    );
  }

  const fallback = buildDefaultSiteConfig({ organizationName: businessName, industry, contactEmail: contactEmail || undefined });
  let config: TenantSiteConfig = fallback;

  const credit = await consumeWebsiteBuilderCredits(supabase, user.id, 'initial_site_generation', { deferDebitUntilCommit: true });
  if (!credit.allowed) return NextResponse.json({ error: credit.error || 'Not enough Website Builder credits', creditsRemaining: credit.balance, upgradeUrl: credit.upgradeUrl || '/store/apps/website-builder' }, { status: 402 });

  // The asset engine needs a site-owned storage prefix. Reserve only
  // after credit admission (and after successful model validation on
  // synchronous requests), then carry the exact CAS token to commit.
  // This unpublished default is reusable, not a billed generation.
  let engineWebsiteId: string | null = reusable?.id || null;
  let engineWebsiteUpdatedAt: string | null = reusable?.updated_at || null;
  async function reserveEngineDraft(): Promise<boolean> {
    signal.throwIfAborted();
    if (engineWebsiteId) return true; // Preserve CAS for legacy null revision tokens.
    const adminForDraft = await requireAdminClient();
    signal.throwIfAborted();
    const { data: draftRow, error: draftError } = await adminForDraft
      .from('user_websites')
      .insert({ user_id: user.id, site_name: businessName, site_config: fallback, template_id: fallback.template.id })
      .select('id, updated_at')
      .single();
    signal.throwIfAborted();
    if (draftError || !draftRow?.id || !draftRow.updated_at) return false;
    engineWebsiteId = draftRow.id;
    engineWebsiteUpdatedAt = draftRow.updated_at;
    return true;
  }
  const reservationUnavailable = () => NextResponse.json(
    { error: 'Could not prepare the website draft. No credits were charged.', retryable: true }, { status: 503 },
  );

  if (body.async === true) {
    // Durable async generation (builder edge-timeout cure, Dec 24, 2026):
    // a full chunked generation on the owned CPU model genuinely exceeds
    // this route's 285s deadline chain, so the synchronous path can never
    // commit a real brief — both December 24 attempts died at ~272-285s
    // with the draft uncommitted. The job row below is the durable form
    // of this exact request: the jobs route advances it across bounded
    // requests, checkpointing every finished chunk, and runs the same
    // validation + commit path once the final chunk lands. No credits
    // move here — the preflight above only proves the balance, and the
    // commit RPC debits atomically at completion, exactly as the
    // synchronous path does.
    if (!await reserveEngineDraft()) return reservationUnavailable();
    const admin = await requireAdminClient();
    signal.throwIfAborted();
    const { data: job, error: jobError } = await admin
      .from('website_generation_jobs')
      .insert({
        user_id: user.id,
        status: 'queued',
        phase: 'queued',
        request_body: body,
        context: {
          reusableWebsiteId: engineWebsiteId,
          reusableWebsiteUpdatedAt: engineWebsiteUpdatedAt,
          plan: Object.hasOwn(PLAN_SITE_LIMITS, plan) ? plan : 'starter',
          isTrial: credit.isTrial,
        },
      })
      .select('id')
      .single();
    if (jobError || !job) {
      return NextResponse.json({ error: 'Could not start the generation job. No credits were charged.', retryable: true }, { status: 503 });
    }
    return NextResponse.json(
      {
        jobId: job.id,
        status: 'queued',
        statusUrl: `/api/apps/website-builder/ai-generate/jobs/${job.id}`,
      },
      { status: 202 },
    );
  }

  signal.throwIfAborted();
  try {
    // Chunked generation (lib/website-builder/chunked-site-generation):
    // the single-shot turn this replaces (~5,212 estimated prompt tokens,
    // 10,000 completion tokens) needed ~554s of prefill + decode on the
    // owned CPU model against its 270s clamp, and died at this route's
    // deadline on every run. The service breaks the job into passes that
    // fit the window at the calibrated rates — site shell, page plan
    // with per-page brief excerpts, then one call per page — and returns
    // the assembled payload in the same shape the code below consumes.
    const { generated } = await generateSiteChunked({
      structuredBrief,
      businessName,
      designPreferences,
      designDirection,
      signal,
      jobId: `sitegen:${user.id.slice(0, 8)}:${Date.now().toString(36)}`,
    });
    const backdropErrors = [...validateHeroBackdropFields(generated), ...validateFooterContactFields(generated), ...validateFooterPresentationFields(generated)];
    if (backdropErrors.length) return NextResponse.json({ error: 'Invalid website presentation configuration.', validation: { valid: false, errors: backdropErrors } }, { status: 422 });
    const pages = sanitizePages(generated.pages);
    config = ensureComposableSiteConfig({
      ...fallback,
      branding: { ...fallback.branding, ...(generated.branding || {}), ...(generated.footer?.showLogo === true ? { logoImage: suppliedFooterLogo(generated.branding?.logoImage, Object.values(answers)) } : {}), logoText: safeString(generated.branding?.logoText, businessName, 160), tagline: safeString(generated.branding?.tagline, fallback.branding.tagline || '', 300) },
      pages: pages.length ? pages : fallback.pages,
      contact: suppliedWebsiteContact(generated.contact, [answers.brief, answers.contacts, answers.locations, answers.scheduling, answers.hours].filter((value): value is string => typeof value === 'string')), 
      navigationGroups: generated.navigationGroups,
      footer: { ...fallback.footer, showLogo: generated.footer?.showLogo, layout: generated.footer?.layout, socialLinks: suppliedFooterSocialLinks(generated.footer?.socialLinks, Object.values(answers)), showContactDetails: generated.footer?.showContactDetails, linkGroups: generated.footer?.linkGroups },
      hero: { ...fallback.hero, backdrop: generated.hero?.backdrop, title: safeString(generated.hero?.title, fallback.hero.title || '', 300), subtitle: safeString(generated.hero?.subtitle, fallback.hero.subtitle || '', 300), ctaText: safeString(generated.hero?.ctaText, fallback.hero.ctaText || '', 160), ctaLink: safeString(generated.hero?.ctaLink, fallback.hero.ctaLink || '', 300) },
    });
    signal.throwIfAborted();
    const committed = await commitWebsiteDraft({
      userId: user.id,
      siteId: reusable?.id,
      siteConfig: config,
      siteName: safeString(answers.businessName, '', 120),
      organizationId: reusable?.organization_id || null,
      subdomain: reusable?.subdomain || null,
      isPublished: false,
    });
    if (committed.error) {
      return NextResponse.json({ error: 'Failed to save the generated website.', details: committed.error }, { status: 500 });
    }
    return NextResponse.json({
      status: 'completed',
      siteId: committed.siteId,
      siteName: committed.siteName,
      siteUrl: committed.siteUrl,
      isPublished: committed.isPublished,
    }, { status: 200 });
  } catch (error) {
    logger.error('Website generation failed', { error });
    return NextResponse.json({ error: 'Website generation failed. Please try again later.' }, { status: 500 });
  }ted.footer?.linkGroups },
      seo: {
        title: safeString(generated.seo?.title, fallback.seo?.title || businessName, 180),
        description: safeString(generated.seo?.description, fallback.seo?.description || '', 500),
        keywords: Array.isArray(generated.seo?.keywords) ? generated.seo.keywords.map((item: unknown) => safeString(item, '', 80)).filter(Boolean).slice(0, 20) : fallback.seo?.keywords,
      },
      meta: { ...(fallback.meta || {}), ...(designDirection ? { designDirection } : {}), generatedBy: 'paris-autonomous-website-builder', parisInterviewCompleted: true, interview: answers, generatedAt: new Date().toISOString(), licensedAssetPolicy: buildLicensedAssetProjectPolicy({ consumer: 'website_builder', plan }) },
    });
  } catch (error) {
    // A cancelled request must surface as a rejection, never as a
    // committed or charged draft: rethrow instead of converting to 502.
    if (signal.aborted) throw error;
    logger.error('[website-builder] PARIS generation failed', error instanceof Error ? error : new Error(String(error)));
    return NextResponse.json(
      { error: 'PARIS could not generate a validated website draft. No credits were charged.', retryable: true },
      { status: 502 },
    );
  }

  config = applyWebsiteDesign(config, designPreferences);
  if (!await reserveEngineDraft()) return reservationUnavailable();
  // Asset engine: the kit goes in force over whatever branding the
  // generator proposed, every section is dressed from the layout
  // library, and every picture is resolved through the pipeline (own
  // photos → owned library → licensed → brand artwork) with its
  // provenance recorded for the publish gate.
  try {
    const engineDeps = await createAssetEngineDeps({
      userId: user.id,
      websiteId: engineWebsiteId,
      allowPlatformPeople: /elevate for humanity/i.test(structuredBrief),
    });
    signal.throwIfAborted();
    config = (await runAssetEngine(config, kitResolution.kit, engineDeps)).config;
  } catch (error) {
    if (signal.aborted) throw error;
    logger.error('[website-builder] asset engine failed', error instanceof Error ? error : new Error(String(error)));
    return NextResponse.json(
      { error: 'The asset engine could not dress this draft (brand kit, layouts, pictures). No credits were charged.', retryable: true },
      { status: 502 },
    );
  }
  config.products = websiteCatalog(config);
  const validation = validateSiteConfig(config);
  if (!validation.valid) {
    logger.warn('[website-builder] generated draft failed validation', { errors: validation.errors });
    return NextResponse.json(
      { error: 'PARIS generated a draft that failed website validation. No credits were charged.', validation, retryable: true },
      { status: 422 },
    );
  }

  signal.throwIfAborted();
  const admin = await requireAdminClient();
  signal.throwIfAborted();
  const { data: committed, error, requestId } = await commitWebsiteDraft(admin, {
    p_actor_id: user.id, p_website_id: engineWebsiteId, p_expected_updated_at: engineWebsiteUpdatedAt,
    p_site_name: businessName, p_template_id: config.template.id, p_site_config: config,
    p_plan: Object.hasOwn(PLAN_SITE_LIMITS, plan) ? plan : 'starter',
    p_operation: 'initial_site_generation', p_charge_trial: credit.isTrial,
  });
  if (error || !committed?.website) return NextResponse.json({ error: 'Could not commit generated draft. Refresh before trying again.',
    creditsCharged: error?.code ? 0 : null, requestId }, { status: error?.code === 'P0409' ? 409 : error?.code === 'P0402' ? 402 : 503 });
  const site = committed.website;
  return NextResponse.json({ website: site, generated: true, editUrl: `/apps/website-builder/edit/${site.id}`,
    creditsCharged: committed.creditsCharged, creditsRemaining: committed.creditsRemaining }, { status: reusable?.id ? 200 : 201 });
}

const auditedGeneration = withApiAudit('/api/apps/website-builder/ai-generate', _POST);

export async function POST(request: NextRequest) {
  return generationResponse(request, (signal) => auditedGeneration(request, signal));
}




