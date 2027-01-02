import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import Link from 'next/link';
import TenantsClient from './TenantsClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  alternates: { canonical: 'https://admin.elevateforhumanity.org/tenants' },
  title: 'Tenant Management | Elevate For Humanity',
  description: 'Manage multi-tenant organizations and configurations.',
};

export default async function TenantsPage() {
  await requireRole(['admin']);
  const supabase = await requireAdminClient();

  const { data: tenants, count } = await supabase
    .from('tenants')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false });

  // Tenant sites are served from user_websites by subdomain, which is not
  // always the tenant slug (Legacy 83: slug legacy83-business, site host
  // legacy83). Show the real published site host when one carries the
  // tenant's name; the slug host remains the fallback.
  const { data: publishedSites } = await supabase
    .from('user_websites')
    .select('subdomain, site_name')
    .eq('is_published', true);
  const siteHostByName = new Map(
    (publishedSites ?? [])
      .filter((site: any) => site.subdomain && site.site_name)
      .map((site: any) => [String(site.site_name).trim().toLowerCase(), `${site.subdomain}.elevateforhumanity.org`]),
  );
  const siteHosts: Record<string, string> = {};
  for (const tenant of tenants ?? []) {
    const host = tenant.name ? siteHostByName.get(String(tenant.name).trim().toLowerCase()) : undefined;
    if (host) siteHosts[tenant.id] = host;
  }

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-7xl mx-auto px-4 py-8">
        <div className="mb-6">
          <nav className="text-sm mb-4">
            <ol className="flex items-center space-x-2 text-slate-700">
              <li><Link href="/" className="hover:text-brand-blue-600">Admin</Link></li>
              <li>/</li>
              <li className="text-slate-900 font-medium">Tenants</li>
            </ol>
          </nav>
        </div>
        <TenantsClient initialTenants={tenants ?? []} totalCount={count ?? 0} siteHosts={siteHosts} />
      </div>
    </div>
  );
}
