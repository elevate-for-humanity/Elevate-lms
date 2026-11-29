import 'server-only';

import { requireAdminClient } from '@/lib/supabase/admin';
import { verifiedTrialOwner } from '@/lib/workspace/trial-owner-email';
import { logger } from '@/lib/logger';
import { startAppTrial } from '@/lib/trial/start-app-trial';
import { hasIndividualAppAccess, syncIndividualAppSubscription } from '@/lib/apps/sync-subscription';

type AdminClient = Awaited<ReturnType<typeof requireAdminClient>>;
type AccessStage =
  | 'identity_ready'
  | 'profile_ready'
  | 'organization_access_ready'
  | 'tenant_access_ready'
  | 'entitlements_ready'
  | 'builder_ready';

export type EnsureTrialOwnerAccessInput = {
  organizationId: string;
  tenantId: string;
  workspaceId: string;
  ownerEmail: string;
  ownerName: string;
  builderUrl?: string;
  websiteMode?: 'new' | 'existing';
  existingUrl?: string | null;
  programs?: string | null;
  /** Individual app the customer demoed, granted as its own 14-day trial. */
  appSlug?: 'website-builder' | 'sam-gov' | 'grants';
  reference: string;
  source: 'managed_trial' | 'demo_conversion' | 'guided_setup';
  db?: AdminClient;
};

export type EnsureTrialOwnerAccessResult =
  | { ok: true; userId: string; builderUrl: string; requiresEmailVerification: false }
  | { ok: false; error: string; stage: AccessStage };

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function recordStage(
  db: AdminClient,
  workspaceId: string,
  stage: AccessStage,
  source: EnsureTrialOwnerAccessInput['source'],
  reference: string,
  error?: string,
) {
  const { data: workspace } = await db
    .from('customer_workspaces')
    .select('metadata')
    .eq('id', workspaceId)
    .maybeSingle();
  const metadata = asObject(workspace?.metadata);
  const onboarding = asObject(metadata.onboarding);
  const stages = asObject(onboarding.stages);
  await db.from('customer_workspaces').update({
    metadata: {
      ...metadata,
      onboarding: {
        ...onboarding,
        source,
        reference,
        last_stage: stage,
        last_error: error ?? null,
        updated_at: new Date().toISOString(),
        stages: {
          ...stages,
          [stage]: {
            status: error ? 'failed' : 'ready',
            at: new Date().toISOString(),
            ...(error ? { error } : {}),
          },
        },
      },
    },
    updated_at: new Date().toISOString(),
  }).eq('id', workspaceId);
}

export async function ensureTrialOwnerAccess(
  input: EnsureTrialOwnerAccessInput,
): Promise<EnsureTrialOwnerAccessResult> {
  const ownerEmail = input.ownerEmail.trim().toLowerCase();
  const ownerName = input.ownerName.trim();
  const authUser = await verifiedTrialOwner(ownerEmail);
  if (!authUser) return { ok: false, stage: 'identity_ready', error: 'Sign in with the verified workspace owner email before completing setup.' };
  const db = input.db ?? (await requireAdminClient());
  // Only internal Website Builder destinations are accepted, never an authentication URL.
  const appSlug = input.appSlug ?? 'website-builder';
  const appPath = appSlug === 'sam-gov' ? '/apps/sam-gov' : appSlug === 'grants' ? '/apps/grants' : '/apps/website-builder';
  const requestedBuilder = appSlug === 'website-builder'
    ? input.builderUrl || appPath
    : `https://www.elevateforhumanity.org${appPath}`;
  const target = new URL(requestedBuilder, 'https://www.elevateforhumanity.org');
  if (target.origin !== 'https://www.elevateforhumanity.org' ||
      !(appSlug === 'website-builder'
        ? ['/apps/website-builder', '/apps/website-builder/import'].includes(target.pathname) || target.pathname.startsWith('/apps/website-builder/edit/')
        : target.pathname === appPath)) {
    return { ok: false, stage: 'identity_ready', error: 'Invalid workspace destination.' };
  }
  const builderUrl = requestedBuilder.startsWith('https://www.elevateforhumanity.org/') ? target.toString() : `${target.pathname}${target.search}`;
  const { data: workspace, error: workspaceError } = await db.from('customer_workspaces')
    .select('id,owner_email,organization_id,tenant_id').eq('id', input.workspaceId).maybeSingle();
  if (workspaceError || !workspace || workspace.owner_email?.trim().toLowerCase() !== ownerEmail ||
      workspace.organization_id !== input.organizationId || workspace.tenant_id !== input.tenantId) {
    return { ok: false, stage: 'identity_ready', error: 'Workspace ownership could not be verified.' };
  }
  const { data: existingOrgMembership, error: orgLookupError } = await db.from('organization_users')
    .select('role,status').eq('organization_id', input.organizationId).eq('user_id', authUser.id).maybeSingle();
  if (orgLookupError || (existingOrgMembership && (existingOrgMembership.status !== 'active' ||
      !['org_owner', 'org_admin'].includes(existingOrgMembership.role)))) {
    return { ok: false, stage: 'organization_access_ready', error: 'Existing organization access cannot be changed by trial setup.' };
  }
  const { data: existingTenantMembership, error: tenantLookupError } = await db.from('tenant_memberships')
    .select('role').eq('tenant_id', input.tenantId).eq('user_id', authUser.id).maybeSingle();
  if (tenantLookupError || (existingTenantMembership && !['owner', 'admin'].includes(existingTenantMembership.role))) {
    return { ok: false, stage: 'tenant_access_ready', error: 'Existing tenant access cannot be changed by trial setup.' };
  }

  const { data: website, error: websiteLookupError } = await db.from('user_websites')
    .select('id, user_id, organization_id, site_config, updated_at')
    .eq('organization_id', input.organizationId)
    .maybeSingle();
  if (websiteLookupError) return { ok: false, stage: 'builder_ready', error: 'Website Builder workspace could not be checked.' };

  if (target.pathname.startsWith('/apps/website-builder/edit/') && (!website?.id || target.pathname !== `/apps/website-builder/edit/${encodeURIComponent(website.id)}`)) {
    return { ok: false, stage: 'builder_ready', error: 'The builder destination does not match this workspace.' };
  }
  if (website?.user_id && website.user_id !== authUser.id) return { ok: false, stage: 'builder_ready', error: 'Website already belongs to another owner.' };

  const fail = async (stage: AccessStage, error: string, cause?: unknown): Promise<EnsureTrialOwnerAccessResult> => {
    logger.error('[trial-owner-access] provisioning stage failed', cause instanceof Error ? cause : undefined, {
      workspaceId: input.workspaceId,
      tenantId: input.tenantId,
      organizationId: input.organizationId,
      ownerEmail,
      stage,
      reference: input.reference,
      error,
    });
    await recordStage(db, input.workspaceId, stage, input.source, input.reference, error).catch(() => {});
    return { ok: false, stage, error };
  };

  await recordStage(db, input.workspaceId, 'identity_ready', input.source, input.reference).catch(() => {});

  const { data: existingProfile, error: profileLookupError } = await db.from('profiles')
    .select('id, email, full_name, role, organization_id, tenant_id')
    .eq('id', authUser.id)
    .maybeSingle();
  if (profileLookupError) return fail('profile_ready', 'Administrator profile could not be checked.', profileLookupError);

  const profilePayload = existingProfile
    ? { id: authUser.id, email: ownerEmail, full_name: ownerName, role: existingProfile.role ?? 'student', organization_id: existingProfile.organization_id ?? input.organizationId, tenant_id: existingProfile.tenant_id ?? input.tenantId }
    : { id: authUser.id, email: ownerEmail, full_name: ownerName, role: 'student', organization_id: input.organizationId, tenant_id: input.tenantId };
  const { error: profileError } = await db.from('profiles').upsert(profilePayload, { onConflict: 'id' });
  if (profileError) return fail('profile_ready', 'Administrator profile could not be linked.', profileError);
  await recordStage(db, input.workspaceId, 'profile_ready', input.source, input.reference).catch(() => {});

  const { error: orgMembershipError } = existingOrgMembership ? { error: null } : await db.from('organization_users').insert(
    { organization_id: input.organizationId, user_id: authUser.id, role: 'org_owner', status: 'active' },
  );
  if (orgMembershipError) return fail('organization_access_ready', 'Organization access could not be provisioned.', orgMembershipError);
  await recordStage(db, input.workspaceId, 'organization_access_ready', input.source, input.reference).catch(() => {});

  const { error: tenantMembershipError } = existingTenantMembership ? { error: null } : await db.from('tenant_memberships').insert(
    { tenant_id: input.tenantId, user_id: authUser.id, role: 'owner' },
  );
  if (tenantMembershipError) return fail('tenant_access_ready', 'Tenant access could not be provisioned.', tenantMembershipError);
  await recordStage(db, input.workspaceId, 'tenant_access_ready', input.source, input.reference).catch(() => {});

  // Grant the app the customer actually demoed. Website Builder is the default
  // entry point, but a SAM.gov or Grants demo must receive that app's access.
  const appTrial = await startAppTrial(authUser.id, appSlug, db);
  if (appTrial.status === 'error') return fail('entitlements_ready', `${appSlug} access could not be provisioned.`);

  const effectiveSubscription = await syncIndividualAppSubscription(authUser.id, appSlug, db);
  if (!hasIndividualAppAccess(effectiveSubscription)) {
    const reason = effectiveSubscription?.access_reason === 'trial_expired'
      ? `${appSlug} trial has expired. Choose a paid plan to continue.`
      : `${appSlug} access is not active.`;
    return fail('entitlements_ready', reason);
  }
  await recordStage(db, input.workspaceId, 'entitlements_ready', input.source, input.reference).catch(() => {});

  if (website?.id) {
    const currentConfig = asObject(website.site_config);
    const currentMeta = asObject(currentConfig.meta);
    const updatedConfig = {
      ...currentConfig,
      meta: {
        ...currentMeta,
        parisInterviewCompleted: currentMeta.parisInterviewCompleted === true,
        connectionMode: input.websiteMode ?? currentMeta.connectionMode ?? 'new',
        sourceWebsiteUrl: input.existingUrl ?? currentMeta.sourceWebsiteUrl ?? null,
        programsIntake: input.programs ?? currentMeta.programsIntake ?? null,
        trialReference: input.reference,
        onboardingSource: input.source,
      },
    };
    const updatedAt = new Date().toISOString();
    let update = db.from('user_websites').update({
      user_id: authUser.id,
      site_config: updatedConfig,
      updated_at: updatedAt,
    }).eq('id', website.id).eq('organization_id', input.organizationId);
    // Onboarding spans multiple calls. Never overwrite a draft edit, ownership
    // change, or organization move that occurred after the verified read.
    update = website.updated_at == null
      ? update.is('updated_at', null)
      : update.eq('updated_at', website.updated_at);
    update = website.user_id == null
      ? update.is('user_id', null)
      : update.eq('user_id', website.user_id);
    const { data: linkedWebsite, error: websiteUpdateError } = await update
      .select('id,user_id,organization_id,updated_at').maybeSingle();
    if (websiteUpdateError) return fail('builder_ready', 'Website Builder ownership could not be linked.', websiteUpdateError);
    if (!linkedWebsite || linkedWebsite.id !== website.id || linkedWebsite.user_id !== authUser.id ||
        linkedWebsite.organization_id !== input.organizationId ||
        !Number.isFinite(Date.parse(linkedWebsite.updated_at || ''))) {
      return fail('builder_ready', 'The website changed during setup. Refresh and retry to preserve its latest draft and owner.');
    }
  }
  await recordStage(db, input.workspaceId, 'builder_ready', input.source, input.reference).catch(() => {});

  return { ok: true, userId: authUser.id, builderUrl, requiresEmailVerification: false };
}
