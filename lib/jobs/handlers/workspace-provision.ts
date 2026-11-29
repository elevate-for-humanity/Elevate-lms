import 'server-only';

import type { ProvisioningJob } from '@/lib/jobs/queue';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { provisionTrialWebsite } from '@/lib/tenant/provision-trial-website';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';
import { emitPlatformEvent, PlatformEventType } from '@/lib/platform/orchestration/events';

/**
 * Async workspace provision: ensure an editable organization draft exists, mark the
 * canonical workspace active only after owner/editor authorization is verified.
 * Unclaimed owners remain pending; completion is emitted only after handoff.
 */
export async function processWorkspaceProvision(job: ProvisioningJob): Promise<void> {
  const payload = job.payload as {
    workspace_id: string;
    tenant_id?: string;
    organization_id: string;
    slug: string;
    template_slug?: string;
    subscription_tier?: string;
    source_platform_event_id?: string;
    source_correlation_id?: string;
  };

  const db = await requireAdminClient();
  const { data: workspace, error: workspaceLookupError } = await db
    .from('customer_workspaces')
    .select('id, tenant_id, slug, display_name, owner_email, organization_id, trial_ends_at, status, subscription_tier, workspace_url, provisioned_by, metadata')
    .eq('id', payload.workspace_id)
    .maybeSingle();

  if (workspaceLookupError) throw workspaceLookupError;
  if (!workspace?.id) throw new Error('Workspace not found');

  const organizationId = payload.organization_id || workspace.organization_id;
  if (!organizationId) throw new Error('Workspace has no organization');

  if (workspace.organization_id && workspace.organization_id !== organizationId) throw new Error('Workspace organization changed');
  const {data:org,error:orgError} = await db.from('organizations').select('name,contact_email').eq('id',organizationId).maybeSingle();
  if (orgError) throw orgError;
  const isPaidProvision = Boolean(payload.source_platform_event_id);
  const trialEndsAt = isPaidProvision ? null : (workspace.trial_ends_at as string | null) ?? new Date(Date.now()+14*24*60*60*1000).toISOString();
  const website = await provisionTrialWebsite({
    organizationId,organizationName:org?.name ?? workspace.display_name ?? payload.slug,subdomain:payload.slug,trialEndsAt,
    contactEmail:workspace.owner_email ?? org?.contact_email ?? undefined,industry:'Training Provider',websiteMode:'new_site',
  });
  if (website.ok === false) {
    await db.from('customer_workspaces').update({status:'failed',provision_error:website.error,updated_at:new Date().toISOString()})
      .eq('id',workspace.id).eq('organization_id',organizationId);
    throw new Error(website.error);
  }
  const priorMetadata = workspace.metadata && typeof workspace.metadata==='object' && !Array.isArray(workspace.metadata) ? workspace.metadata : {};
  const { data: site, error: siteError } = await db.from('user_websites')
    .select('id,user_id,organization_id').eq('id', website.websiteId).maybeSingle();
  if (siteError || !site || site.id !== website.websiteId || site.organization_id !== organizationId) {
    throw new Error('Private website ownership receipt could not be verified.');
  }
  // A private draft URL is not proof that anyone can open its editor. Reuse
  // the real editor authorization, scoped to the stored owner or staff actor.
  const editorActorId = site.user_id || workspace.provisioned_by;
  const editorAuthorized = Boolean(editorActorId && await canManageHostedWebsite(db, site.id, editorActorId));
  const editorAccess = editorAuthorized ? await getWebsiteBuilderAccess(editorActorId, db) : null;
  const editorReady = editorAuthorized && editorAccess?.allowed === true;
  const ownerReady = Boolean(site.user_id && editorReady);
  const nextStatus = ownerReady ? 'active' : 'pending';
  const nextWorkspaceUrl = editorReady ? website.builderUrl : null;
  const ownerOnboarding = site.user_id ? 'claimed' : 'unclaimed';
  const alreadyReady = workspace.status===nextStatus && workspace.workspace_url===nextWorkspaceUrl &&
    priorMetadata.website_id===website.websiteId && priorMetadata.public_preview_url===website.publicUrl &&
    priorMetadata.editor_ready===editorReady && priorMetadata.owner_onboarding===ownerOnboarding;
  if (!alreadyReady) {
    const metadata:Record<string,unknown> = {
      ...priorMetadata,website_id:website.websiteId,builder_url:nextWorkspaceUrl,public_preview_url:website.publicUrl,
      editor_ready:editorReady,owner_onboarding:ownerOnboarding,
      ...(editorReady ? { editor_actor_id:editorActorId } : { editor_actor_id:null }),
      template_slug:payload.template_slug ?? priorMetadata.template_slug ?? null,job_id:job.id,paid_provisioning:isPaidProvision,
      ...(payload.source_platform_event_id ? {source_platform_event_id:payload.source_platform_event_id}:{}),
    };
    const {data:readyWorkspace,error:workspaceUpdateError}=await db.from('customer_workspaces').update({
      status:nextStatus,workspace_url:nextWorkspaceUrl,trial_ends_at:trialEndsAt,
      subscription_tier:payload.subscription_tier ?? workspace.subscription_tier,provision_error:null,
      provisioned_at:ownerReady ? new Date().toISOString() : null,metadata,updated_at:new Date().toISOString(),
    }).eq('id',workspace.id).eq('organization_id',organizationId).select('id,status,workspace_url').maybeSingle();
    if (workspaceUpdateError) throw workspaceUpdateError;
    if (!readyWorkspace || readyWorkspace.status!==nextStatus || readyWorkspace.workspace_url!==nextWorkspaceUrl) {
      throw new Error('Workspace readiness could not be recorded. Retry to reconcile the private editor.');
    }
  }
  logger.info('[workspace_provision] private editor handoff checked',{workspaceId:workspace.id,websiteId:website.websiteId,editorReady,ownerOnboarding,publicSiteVerified:website.publicUrl!==null});
  if (!ownerReady) return; // Owner onboarding has not completed; never emit false completion.

  if (!payload.source_platform_event_id) return;

  const tenantId = payload.tenant_id || workspace.tenant_id || job.tenant_id;
  const correlationId = payload.source_correlation_id || job.correlation_id || payload.source_platform_event_id;

  const { data: existingCompletion } = await db
    .from('provisioning_events')
    .select('id')
    .eq('correlation_id', correlationId)
    .eq('step', 'platform_workspace')
    .eq('status', 'completed')
    .limit(1)
    .maybeSingle();

  if (!existingCompletion?.id) {
    const { error: provisioningEventError } = await db.from('provisioning_events').insert({
      tenant_id: tenantId ?? null,
      correlation_id: correlationId,
      step: 'platform_workspace',
      status: 'completed',
      metadata: {
        source_event_id: payload.source_platform_event_id,
        workspace_id: workspace.id,
        website_id: website.websiteId,
        public_site_verified: website.publicUrl !== null,
        plan: payload.subscription_tier ?? workspace.subscription_tier ?? null,
        automated: true,
        verified_resource: true,
      },
      environment: process.env.NODE_ENV ?? 'production',
    });
    if (provisioningEventError) throw provisioningEventError;
  }

  await emitPlatformEvent(db, {
    eventType: PlatformEventType.PROVISIONING_COMPLETED,
    category: 'provisioning',
    source: 'jobs.workspace-provision',
    tenantId: tenantId ?? null,
    subjectType: 'tenant',
    subjectId: tenantId ?? workspace.id,
    correlationId,
    idempotencyKey: `provisioning-completed:${payload.source_platform_event_id}`,
    dispatch: false,
    payload: {
      kind: 'platform_workspace',
      source_event_id: payload.source_platform_event_id,
      workspace_id: workspace.id,
      website_id: website.websiteId,
      public_site_verified: website.publicUrl !== null,
      verified_resource: true,
    },
  });
}
