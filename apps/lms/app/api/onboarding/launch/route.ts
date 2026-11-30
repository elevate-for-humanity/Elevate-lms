// PUBLIC ROUTE: one-shot business launch (workspace + website; LMS authoring is deferred to Course Builder)
import { NextRequest } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeError, safeInternalError, safeOk } from '@/lib/api/safe-error';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { withRuntime } from '@/lib/api/withRuntime';
import { hydrateProcessEnv } from '@/lib/secrets';
import { requireTrialOwnerMailbox } from '@/lib/workspace/trial-owner-email';
import { ensureTrialOwnerAccess } from '@/lib/workspace/ensure-trial-owner-access';
import { startWorkspaceTrial } from '@/lib/workspace/start-workspace-trial';
import { requireAdminClient } from '@/lib/supabase/admin';
import { aiChat } from '@/lib/ai/ai-service';
import { logger } from '@/lib/logger';
import { isUntouchedProvisionedWebsite, markWebsiteDraftAuthored } from '@/lib/website-builder/draft-authorship';
import { bridgeLegacyPatchIntoComposition } from '@/lib/tenant/legacy-composition-bridge';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';

// PostgreSQL owns this write token and can advance it by one microsecond even
// when the application clock is behind. Do not round its revision to JS millis.
function databaseRevisionMicros(value: unknown): bigint | null {
  if (typeof value !== 'string') return null;
  const match = value.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/);
  if (!match) return null;
  const wholeSeconds = Date.parse(`${match[1]}${match[3]}`);
  return Number.isFinite(wholeSeconds)
    ? BigInt(wholeSeconds) * 1000n + BigInt((match[2] ?? '').padEnd(6, '0'))
    : null;
}

type LaunchBody = {
  organizationName: string;
  ownerEmail: string;
  ownerName?: string;
  industry?: string;
  businessDescription?: string;
  template?: string;
  includeLms?: boolean;
};

async function _POST(request: NextRequest) {
  await hydrateProcessEnv();
  const rateLimited = await applyRateLimit(request, 'contact');
  if (rateLimited) return rateLimited;

  try {
    const body = (await request.json()) as LaunchBody;
    const organizationName = body.organizationName?.trim();
    const ownerEmail = body.ownerEmail?.trim().toLowerCase();

    if (!organizationName || organizationName.length < 2) return safeError('organizationName is required', 400);
    if (!ownerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) return safeError('Valid ownerEmail is required', 400);

    const verification = await requireTrialOwnerMailbox(request, ownerEmail);
    if (verification) return verification;

    const trial = await startWorkspaceTrial({
      organizationName,
      ownerEmail,
      ownerName: body.ownerName,
      industry: body.industry ?? 'Training Provider',
      plan: 'builder',
    });

    if (trial.ok === false) return safeError(trial.error, trial.status ?? 500);

    const access = await ensureTrialOwnerAccess({
      workspaceId: trial.workspaceId, organizationId: trial.organizationId, tenantId: trial.tenantId,
      ownerEmail, ownerName: body.ownerName?.trim() || organizationName,
      builderUrl: trial.builderUrl, reference: `launch_${trial.workspaceId}`, source: 'guided_setup',
    });
    if (access.ok === false) return safeError(access.error, 403);

    let aiSiteEnhanced = false;
    if (body.businessDescription?.trim()) {
      try {
        const adminDb = await requireAdminClient();
        const editor = new URL(access.builderUrl, 'https://www.elevateforhumanity.org');
        const websiteId = editor.pathname.match(/^\/apps\/website-builder\/edit\/([^/]+)$/)?.[1];
        const { data: site, error: siteError } = websiteId
          ? await adminDb.from('user_websites')
              .select('id,user_id,organization_id,site_name,is_published,status,site_config,updated_at')
              .eq('id', decodeURIComponent(websiteId))
              .eq('organization_id', trial.organizationId)
              .eq('user_id', access.userId)
              .maybeSingle()
          : { data: null, error: null };
        // Recovery may return a published website or an unfinished interview
        // with real customer edits. Neither permits implicit template authoring.
        if (!siteError && site?.id && site.user_id === access.userId &&
            site.organization_id === trial.organizationId && site.status === 'draft' &&
            isUntouchedProvisionedWebsite(site)) {
          const result = await aiChat({
            providerPolicy: 'owned-only',
            messages: [
              { role: 'system', content: 'You write concise marketing homepage copy for workforce training businesses. Return JSON: {"heroTitle","heroSubtitle","aboutParagraph","services":[{"title","description"}]}' },
              { role: 'user', content: `Business: ${organizationName}. Industry: ${body.industry ?? 'training'}. Description: ${body.businessDescription}` },
            ],
            temperature: 0.6,
            maxTokens: 800,
          });
          const jsonMatch = (result.content ?? '').match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
            if (typeof parsed.heroTitle !== 'string' || typeof parsed.heroSubtitle !== 'string' ||
                typeof parsed.aboutParagraph !== 'string' || !Array.isArray(parsed.services) ||
                !parsed.services.every((service) => service && typeof service === 'object' &&
                  !Array.isArray(service) && typeof service.title === 'string' && typeof service.description === 'string')) {
              throw new Error('Homepage copy response was incomplete.');
            }
            const services = parsed.services.map((service) => ({ title: service.title, description: service.description }));
            const cfg = site.site_config as TenantSiteConfig;
            const homepage = { ...cfg.homepage, heroTitle: parsed.heroTitle, heroSubtitle: parsed.heroSubtitle, aboutParagraph: parsed.aboutParagraph };
            const patch = { homepage };
            const config = markWebsiteDraftAuthored(bridgeLegacyPatchIntoComposition({
              ...cfg, homepage, services, aiGenerated: true,
            } as TenantSiteConfig, patch, cfg), cfg);
            let update = adminDb.from('user_websites').update({ site_config: config })
              .eq('id', site.id).eq('organization_id', trial.organizationId).eq('user_id', access.userId)
              .eq('is_published', false).eq('status', 'draft');
            // AI generation may take seconds. Preserve every intervening save,
            // ownership transfer, organization move or publication change.
            update = site.updated_at == null ? update.is('updated_at', null) : update.eq('updated_at', site.updated_at);
            const { data: saved, error: saveError } = await update
              .select('id,user_id,organization_id,is_published,status,updated_at').maybeSingle();
            const savedRevision = databaseRevisionMicros(saved?.updated_at);
            const previousRevision = databaseRevisionMicros(site.updated_at);
            aiSiteEnhanced = !saveError && saved?.id === site.id && saved.user_id === access.userId &&
              saved.organization_id === trial.organizationId && saved.is_published === false &&
              saved.status === 'draft' && savedRevision !== null &&
              (site.updated_at == null || (previousRevision !== null && savedRevision > previousRevision));
          }
        }
      } catch (error) {
        logger.warn('[onboarding/launch] AI site enhancement skipped', error instanceof Error ? error : String(error));
      }
    }

    // A public LMS onboarding route must never create or author canonical courses.
    // When LMS setup is requested, create the workspace now and defer course creation
    // to the authenticated Studio -> Course Builder authority after the owner signs in.
    const lmsSeeded = false;
    const lmsSeedDeferred = body.includeLms === true;

    return safeOk({
      workspaceId: trial.workspaceId,
      organizationId: trial.organizationId,
      slug: trial.slug,
      publicPreviewUrl: trial.publicPreviewUrl,
      dashboardUrl: access.builderUrl,
      requiresEmailVerification: false,
      trialEndsAt: trial.trialEndsAt,
      aiSiteEnhanced,
      lmsSeeded,
      lmsSeedDeferred,
      nextSteps: [
        { label: 'View public site', href: trial.publicPreviewUrl },
        { label: 'Open Website Builder', href: access.builderUrl },
        ...(lmsSeedDeferred
          ? [{ label: 'Build your first course', href: '/studio/courses' }]
          : []),
        { label: 'Choose a plan', href: '/store/plans' },
      ],
    });
  } catch (error) {
    return safeInternalError(error, 'Launch failed');
  }
}

export const POST = withRuntime(withApiAudit('/api/onboarding/launch', _POST));
