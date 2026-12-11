import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';
import { withWebsitePublicationLinks } from '@/lib/website-builder/publication-links';
import { redirect, notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { WebsiteLifecyclePanel } from '@/components/website-builder/WebsiteLifecyclePanel';
import { WebsiteAdvancedSettings } from '@/components/website-builder/WebsiteAdvancedSettings';
import { AutonomousWebsiteBuilder } from '@/components/website-builder/AutonomousWebsiteBuilder';
import { WebsiteConfigProvider } from '@/components/website-builder/WebsiteConfigProvider';
import { ZeroCodeStructureEditor } from '@/components/website-builder/ZeroCodeStructureEditor';
import { DomainPanel } from '@/components/website-builder/DomainPanel';
import { BusinessCardsPanel } from '@/components/website-builder/BusinessCardsPanel';
import { buildDefaultSiteConfig, mergeSiteConfig } from '@/lib/tenant/default-site-config';
import { ensureComposableSiteConfig } from '@/lib/tenant/site-composition';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { startAppTrial } from '@/lib/trial/start-app-trial';
import { WebsiteClaimsPanel } from '@/components/website-builder/WebsiteClaimsPanel';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const metadata = { robots: { index: false, follow: false } };

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ websiteId: string }> };

export default async function WebsiteEditorPage({ params }: Props) {
  const { websiteId } = await params;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect(`/login?redirect=/apps/website-builder/edit/${websiteId}`);

  let access = await getWebsiteBuilderAccess(user.id, supabase);
  if (!access.allowed && access.reason === 'subscription_required') {
    // Mirror the builder landing page: a signed-in customer following a
    // bookmarked or shared editor link starts the trial instead of being
    // bounced to the store with no way forward.
    const trial = await startAppTrial(user.id, 'website-builder', supabase);
    if (trial.status === 'error') redirect('/store/apps/website-builder?reason=trial-start-failed');
    access = await getWebsiteBuilderAccess(user.id, supabase);
  }
  if (!access.allowed) redirect(access.upgradeUrl || `/store/apps/website-builder?reason=${encodeURIComponent(access.reason || 'inactive')}`);

  const admin = await requireAdminClient();
  const { data: site } = await admin
    .from('user_websites')
    .select('id, user_id, site_name, subdomain, is_published, site_config')
    .eq('id', websiteId)
    .maybeSingle();

  if (!site || !(await canManageHostedWebsite(admin, websiteId, user.id))) notFound();
  const [publication] = await withWebsitePublicationLinks(admin, [site]);

  const name = (site.site_name as string | null) ?? 'My Site';
  const base = buildDefaultSiteConfig({ organizationName: name });
  const config = ensureComposableSiteConfig(
    site.site_config && typeof site.site_config === 'object'
      ? mergeSiteConfig(base, site.site_config as Partial<TenantSiteConfig>)
      : base,
  );

  return (
    <WebsiteConfigProvider key={site.id} initialConfig={config} initiallyPublished={Boolean(site.is_published)}>
      <WebsiteLifecyclePanel websiteId={site.id} isPublished={Boolean(site.is_published)} />
      <AutonomousWebsiteBuilder
        websiteId={site.id}
        initialSiteName={name}
        initialSubdomain={(site.subdomain as string | null) ?? null}
        initialPublicUrl={publication.publicUrl}
        initiallyPublished={Boolean(site.is_published)}
        initialConfig={config}
      />
      <ZeroCodeStructureEditor websiteId={site.id} initialConfig={config} />
      <BusinessCardsPanel websiteId={site.id} />
      <WebsiteClaimsPanel websiteId={site.id} />
      <DomainPanel websiteId={site.id} isPublished={Boolean(site.is_published)} />
      <WebsiteAdvancedSettings websiteId={site.id} initialConfig={config} />
    </WebsiteConfigProvider>
  );
}
