import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { hydrateProcessEnv } from '@/lib/secrets';
import { generateSiteChunked } from '@/lib/website-builder/chunked-site-generation';
import { ChunkedGenerationError } from '@/lib/ai/chunked-generation';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import { ensureComposableSiteConfig, sanitizePages } from '@/lib/tenant/site-composition';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';
import { validateSiteConfig, validateHeroBackdropFields } from '@/lib/tenant/site-validation';
import { validateFooterPresentationFields, suppliedFooterSocialLinks, suppliedFooterLogo } from '@/lib/tenant/footer-presentation';
import { validateFooterContactFields, suppliedWebsiteContact } from '@/lib/tenant/footer-contact';
import { commitWebsiteDraft } from '@/lib/apps/website-builder-draft-commit';
import { consumeWebsiteBuilderCredits } from '@/lib/apps/website-builder-trial';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { isUntouchedProvisionedWebsite, selectWebsiteGenerationTarget } from '@/lib/website-builder/draft-authorship';
import { missingRequiredWebsiteAnswers, type WebsiteInterviewAnswers } from '@/lib/website-builder/interview';
import { applyWebsiteDesign, interviewWebsiteDesign, readWebsiteDesign, websiteCatalog } from '@/lib/website-builder/design-choices';
import { buildLicensedAssetProjectPolicy } from '@/lib/media/licensed-asset-policy';
import { logger } from '@/lib/logger';
import { resolveBrandKit, runAssetEngine } from '@/lib/website-builder/asset-engine';
import { createAssetEngineDeps } from '@/lib/website-builder/asset-engine/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Durable async website generation — the jobs half of the builder
 * edge-timeout cure (Dec 24, 2026).
 *
 * Why this exists: a full chunked generation on the owned CPU model
 * takes longer than any single HTTP request may live (the deadline
 * chain caps a request at 285s; both December 24 generation attempts
 * died at ~272-285s with nothing committed). POSTing here ADVANCES a
 * durable job (created by the ai-generate route with `async: true`):
 * each advance runs chunks until its own budget is spent, checkpointing
 * every finished chunk into the job row the moment its turn completes,
 * then returns 202. The next advance resumes from those checkpoints —
 * finished passes are never re-run or re-billed — and the advance that
 * finishes the last chunk runs the identical validation, design and
 * commit path the synchronous route runs, exactly once.
 *
 * Chunk turns are sized against the full 285s chain window: on the
 * owned CPU model a single chunk turn is prefill-bound (a whole-brief
 * prompt at ~27 tok/s plus the 45s reserve), so a smaller window fits
 * NO chunk at all — the first advance proved it (both jobs failed in
 * ~50-100ms with the fit check rejecting every turn). Each advance
 * therefore mirrors one synchronous window: turns run against the
 * 285s deadline, the 270s start budget pauses the run cleanly between
 * chunks, and checkpoints carry progress to the next advance.
 */
const ADVANCE_BUDGET_MS = 270_000;
const ADVANCE_CHUNK_WINDOW_MS = 285_000;
/** An advance whose heartbeat is older than this is considered dead
 * (its request was killed mid-flight) and may be taken over. */
const ADVANCE_STALE_MS = 360_000;

const PLAN_SITE_LIMITS: Record<string, number | null> = { starter: 1, professional: 3, enterprise: null };

type JobRow = {
  id: string;
  user_id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  phase: string | null;
  request_body: Record<string, unknown>;
  context: Record<string, unknown>;
  chunks: Record<string, string>;
  result_website_id: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
  heartbeat_at: string;
};

function safeString(value: unknown, fallback = '', max = 1600): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : fallback;
}

async function loadJob(_request: NextRequest, jobId: string) {
  await hydrateProcessEnv();
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return { error: NextResponse.json({ error: 'AUTH_PROVIDER_UNAVAILABLE', message: 'Authentication verification is temporarily unavailable. Retry shortly.' }, { status: 503, headers: { 'Retry-After': '30' } }) };
  }
  const user = verifiedSession.user;
  if (!user?.id) return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) };
  const admin = await requireAdminClient();
  const { data: job, error } = await admin
    .from('website_generation_jobs')
    .select('id, user_id, status, phase, request_body, context, chunks, result_website_id, result, error, heartbeat_at')
    .eq('id', jobId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) return { error: NextResponse.json({ error: 'Could not load the generation job.' }, { status: 503 }) };
  if (!job) return { error: NextResponse.json({ error: 'Generation job not found' }, { status: 404 }) };
  return { supabase, admin, user, job: job as JobRow };
}

function jobStatusBody(job: JobRow) {
  return {
    jobId: job.id,
    status: job.status,
    phase: job.phase,
    completedChunks: Object.keys(job.chunks || {}).length,
    ...(job.result_website_id ? { websiteId: job.result_website_id } : {}),
    ...(job.error ? { error: job.error } : {}),
    ...(job.status === 'completed' && job.result ? { result: job.result } : {}),
  };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  const loaded = await loadJob(request, jobId);
  if ('error' in loaded) return loaded.error;
  return NextResponse.json(jobStatusBody(loaded.job));
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  const loaded = await loadJob(request, jobId);
  if ('error' in loaded) return loaded.error;
  const { supabase, admin, user } = loaded;
  let job = loaded.job;

  if (job.status === 'completed') {
    return NextResponse.json(job.result ?? jobStatusBody(job), { status: 200 });
  }
  if (job.status === 'failed') {
    return NextResponse.json({ error: job.error || 'Generation failed', ...jobStatusBody(job) }, { status: 422 });
  }
  if (job.status === 'running' && Date.now() - new Date(job.heartbeat_at).getTime() < ADVANCE_STALE_MS) {
    // A client whose advance request died at the transport edge (the
    // LB drops the connection while the instance keeps working) sees
    // this note and may believe nothing is running — while the orphaned
    // advance in fact keeps checkpointing chunks server-side until its
    // own budget ends. Say exactly that, so callers poll the job status
    // instead of concluding the generation stalled.
    return NextResponse.json({ ...jobStatusBody(job), note: 'An advance is already in flight for this job. A disconnected advance keeps running and checkpointing server-side until its budget ends; poll the job status (GET) rather than re-advancing.' }, { status: 202 });
  }

  const startedAt = Date.now();
  const claim = await admin
    .from('website_generation_jobs')
    .update({ status: 'running', phase: 'generating', heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', job.id)
    .eq('user_id', user.id)
    .select('id')
    .single();
  if (claim.error || !claim.data) {
    return NextResponse.json({ error: 'Could not claim the generation job. Retry shortly.' }, { status: 503 });
  }

  const failJob = async (message: string, status: number, extra: Record<string, unknown> = {}) => {
    await admin
      .from('website_generation_jobs')
      .update({ status: 'failed', phase: 'failed', error: message, heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', job.id)
      .eq('user_id', user.id);
    return NextResponse.json({ error: message, ...extra }, { status });
  };

  // ── Rebuild the exact prepared request the synchronous route builds
  // from the stored body (normalization is deterministic; the job row
  // carries the customer's original request verbatim). ──────────────
  const body = (job.request_body || {}) as Record<string, unknown>;
  const rawAnswers = body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers)
    ? body.answers as Record<string, unknown>
    : body as Record<string, unknown>;
  const answers: WebsiteInterviewAnswers = Object.fromEntries(
    Object.entries(rawAnswers).map(([key, value]) => [key, safeString(value, '', 3000)]),
  );
  const briefMode = typeof body.brief === 'string';
  const allowedDesigns = ['executive', 'modern', 'creative', 'minimal', 'retail', 'botanical'] as const;
  const designDirection = typeof body.designDirection === 'string' && allowedDesigns.some((item) => item === body.designDirection) ? body.designDirection : null;
  if (briefMode) {
    const brief = safeString(body.brief, '', 12000);
    const name = safeString(body.businessName, '', 120);
    if (!name || brief.length < 40 || (body.brief as string).length > 12000) {
      return failJob('Provide a business name and a description between 40 and 12,000 characters.', 400);
    }
    for (const key of Object.keys(answers)) delete answers[key];
    answers.businessName = name;
    answers.siteOwnerType = 'business';
    answers.brief = brief;
  }
  const designPreferences = body.designPreferences ? readWebsiteDesign(body.designPreferences) : briefMode ? readWebsiteDesign({ template: designDirection }) : interviewWebsiteDesign(answers);
  const missing = briefMode ? [] : missingRequiredWebsiteAnswers(answers);
  if (missing.length) {
    return failJob('Complete the required PARIS interview questions before generation.', 400, { missing });
  }
  const businessName = safeString(answers.businessName, '', 120);
  const siteOwnerType = answers.siteOwnerType === 'individual' ? 'individual' : 'business or organization';
  const industry = safeString(answers.industry, '', 500);
  const contactEmail = safeString(user.email, '', 240);
  const structuredBrief = JSON.stringify({ websiteFor: siteOwnerType, ...answers, designPreferences, ...(designDirection ? { designDirection } : {}) }, null, 2).slice(0, 24000);

  // Access + plan state are re-read at completion time (the commit is
  // what must be authorized, and it happens now, not at job creation).
  // Owned sites are read through the admin client, scoped to the
  // job owner's user id: the privileged-session (AAL2) RLS policy on
  // user_websites hides a customer's own rows from the session client
  // for ordinary sessions, so a bound generation target read as
  // missing and every pre-reserved draft failed as "changed" before
  // generation could start.
  const [access, sitesResult] = await Promise.all([
    getWebsiteBuilderAccess(user.id, supabase),
    admin.from('user_websites').select('id, site_name, site_config, organization_id, subdomain, is_published, updated_at').eq('user_id', user.id).order('updated_at', { ascending: false }),
  ]);
  if (sitesResult.error) return failJob('Could not load your existing websites. No new website was created.', 503);
  const ownedSites = sitesResult.data;
  if (!access.allowed) {
    return failJob('Website Builder subscription or active trial required', 403, { reason: access.reason, upgradeUrl: access.upgradeUrl || '/store/apps/website-builder' });
  }
  const target = selectWebsiteGenerationTarget(ownedSites, job.context);
  if (target.ok === false) return failJob('The website draft changed after generation was requested. Refresh before trying again. No credits were charged.', 409);
  const reusable = target.website;
  const completedCount = (ownedSites || []).filter((site) => !isUntouchedProvisionedWebsite(site)).length;
  const plan = access.plan || 'starter';
  const limit = Object.hasOwn(PLAN_SITE_LIMITS, plan) ? PLAN_SITE_LIMITS[plan] : 1;
  if (!reusable && limit !== null && completedCount >= limit) {
    return failJob(`${plan} plan allows ${limit} website${limit === 1 ? '' : 's'}`, 409, { upgradeUrl: '/store/apps/website-builder' });
  }

  // Brand kit, required (builder asset engine, Dec 25, 2026) — the same
  // rule the synchronous route enforces: no kit, no build, and the job
  // fails with the ask instead of generating on a default palette.
  const kitResolution = resolveBrandKit({
    businessName,
    explicitKit: body.brandKit,
    answers,
    designChosen: Boolean(body.designPreferences),
    designPreferences,
    designDirection,
    existingConfig: (reusable?.site_config as TenantSiteConfig | null) || null,
  });
  if (kitResolution.ok === false) {
    return failJob('This build needs your brand before it starts: choose a design direction, or provide your brand colors. The builder never invents a palette for a business.', 422, { code: 'BRAND_KIT_REQUIRED', missing: kitResolution.missing });
  }

  const credit = await consumeWebsiteBuilderCredits(supabase, user.id, 'initial_site_generation', { deferDebitUntilCommit: true });
  if (!credit.allowed) {
    return failJob(credit.error || 'Not enough Website Builder credits', 402, { creditsRemaining: credit.balance, upgradeUrl: credit.upgradeUrl || '/store/apps/website-builder' });
  }

  // ── Advance the chunked generation, checkpointing every chunk. ────
  const checkpoints = new Map<string, string>(Object.entries(job.chunks || {}));
  const persistChunk = async (outcome: { id: string; content?: string }) => {
    if (typeof outcome.content !== 'string') return;
    checkpoints.set(outcome.id, outcome.content);
    await admin
      .from('website_generation_jobs')
      .update({ chunks: Object.fromEntries(checkpoints), phase: outcome.id, heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', job.id)
      .eq('user_id', user.id);
  };

  let generated: Record<string, any> & { pages: any[] };
  try {
    const result = await generateSiteChunked({
      structuredBrief,
      businessName,
      designPreferences,
      designDirection,
      jobId: `sitegen-job:${job.id}`,
      completedChunks: checkpoints,
      timeoutMs: ADVANCE_CHUNK_WINDOW_MS,
      shouldPause: () => Date.now() - startedAt > ADVANCE_BUDGET_MS,
      onChunkComplete: persistChunk,
    });
    generated = result.generated;
  } catch (error) {
    if (error instanceof ChunkedGenerationError && error.code === 'CHUNK_PAUSED') {
      const { data: refreshed } = await admin
        .from('website_generation_jobs')
        .update({ status: 'queued', phase: error.chunkId ? `paused-before:${error.chunkId}` : 'paused', heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', job.id)
        .eq('user_id', user.id)
        .select('id, user_id, status, phase, request_body, context, chunks, result_website_id, result, error, heartbeat_at')
        .single();
      job = (refreshed as JobRow) || { ...job, status: 'queued', chunks: Object.fromEntries(checkpoints) };
      return NextResponse.json({ ...jobStatusBody(job), note: 'Generation is progressing in durable chunks; advance again to continue.' }, { status: 202 });
    }
    logger.error('[website-builder] async PARIS generation failed', error instanceof Error ? error : new Error(String(error)));
    return failJob('PARIS could not generate a validated website draft. No credits were charged.', 502, { retryable: true, diagnostic: (error instanceof Error ? error.message : String(error)).slice(0, 600) });
  }

  // ── Identical assembly, validation and commit path as the
  // synchronous route — run once, by the advance that finishes. ──────
  const fallback = buildDefaultSiteConfig({ organizationName: businessName, industry, contactEmail: contactEmail || undefined });
  const backdropErrors = [...validateHeroBackdropFields(generated), ...validateFooterContactFields(generated), ...validateFooterPresentationFields(generated)];
  if (backdropErrors.length) {
    return failJob('Invalid website presentation configuration.', 422, { validation: { valid: false, errors: backdropErrors } });
  }
  const pages = sanitizePages(generated.pages);
  if (!pages.length) return failJob('PARIS did not generate any website pages. No credits were charged.', 422, { retryable: true });
  let config: TenantSiteConfig = ensureComposableSiteConfig({
    ...fallback,
    branding: { ...fallback.branding, ...(generated.branding || {}), ...(generated.footer?.showLogo === true ? { logoImage: suppliedFooterLogo(generated.branding?.logoImage, Object.values(answers)) } : {}), logoText: safeString(generated.branding?.logoText, businessName, 160), tagline: safeString(generated.branding?.tagline, fallback.branding.tagline || '', 300) },
    pages,
    contact: suppliedWebsiteContact(generated.contact, [answers.brief, answers.contacts, answers.locations, answers.scheduling, answers.hours].filter((value): value is string => typeof value === 'string')),
    navigationGroups: generated.navigationGroups,
    footer: { ...fallback.footer, showLogo: generated.footer?.showLogo, layout: generated.footer?.layout, socialLinks: suppliedFooterSocialLinks(generated.footer?.socialLinks, Object.values(answers)), showContactDetails: generated.footer?.showContactDetails, linkGroups: generated.footer?.linkGroups },
    seo: {
      title: safeString(generated.seo?.title, fallback.seo?.title || businessName, 180),
      description: safeString(generated.seo?.description, fallback.seo?.description || '', 500),
      keywords: Array.isArray(generated.seo?.keywords) ? generated.seo.keywords.map((item: unknown) => safeString(item, '', 80)).filter(Boolean).slice(0, 20) : fallback.seo?.keywords,
    },
    meta: { ...(fallback.meta || {}), ...(designDirection ? { designDirection } : {}), generatedBy: 'paris-autonomous-website-builder', parisInterviewCompleted: true, interview: answers, generatedAt: new Date().toISOString(), licensedAssetPolicy: buildLicensedAssetProjectPolicy({ consumer: 'website_builder', plan }) },
  });
  config = applyWebsiteDesign(config, designPreferences);
  // Asset engine: kit in force, library layouts on every section,
  // pictures resolved through the pipeline with provenance recorded —
  // the identical treatment the synchronous route applies.
  try {
    const engineDeps = await createAssetEngineDeps({
      userId: user.id,
      websiteId: reusable?.id || null,
      allowPlatformPeople: /elevate for humanity/i.test(structuredBrief),
    });
    config = (await runAssetEngine(config, kitResolution.kit, engineDeps)).config;
  } catch (error) {
    logger.error('[website-builder] async asset engine failed', error instanceof Error ? error : new Error(String(error)));
    return failJob('The asset engine could not dress this draft (brand kit, layouts, pictures). No credits were charged.', 502, { retryable: true });
  }
  config.products = websiteCatalog(config);
  const validation = validateSiteConfig(config, { forGeneration: true });
  if (!validation.valid) {
    logger.warn('[website-builder] async generated draft failed validation', { errors: validation.errors });
    return failJob('PARIS generated a draft that failed website validation. No credits were charged.', 422, { validation, retryable: true });
  }

  const { data: committed, error: commitError, requestId } = await commitWebsiteDraft(admin, {
    p_actor_id: user.id, p_website_id: reusable?.id || null, p_expected_updated_at: reusable?.updated_at || null,
    p_site_name: businessName, p_template_id: config.template.id, p_site_config: config,
    p_plan: Object.hasOwn(PLAN_SITE_LIMITS, plan) ? plan : 'starter',
    p_operation: 'initial_site_generation', p_charge_trial: credit.isTrial,
  });
  if (commitError || !committed?.website) {
    return failJob('Could not commit generated draft. Refresh before trying again.', commitError?.code === 'P0409' ? 409 : commitError?.code === 'P0402' ? 402 : 503, {
      creditsCharged: commitError?.code ? 0 : null, requestId,
    });
  }
  const site = committed.website;
  const responseBody = {
    website: site, generated: true, editUrl: `/apps/website-builder/edit/${site.id}`,
    creditsCharged: committed.creditsCharged, creditsRemaining: committed.creditsRemaining,
  };
  await admin
    .from('website_generation_jobs')
    .update({ status: 'completed', phase: 'completed', result_website_id: site.id, result: responseBody, error: null, heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', job.id)
    .eq('user_id', user.id);
  return NextResponse.json(responseBody, { status: reusable?.id ? 200 : 201 });
}
