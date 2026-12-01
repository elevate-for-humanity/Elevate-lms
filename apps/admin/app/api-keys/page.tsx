import { requireRole } from '@/lib/auth/require-role';
import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';
import { ApiKeysClient } from './ApiKeysClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'API Keys | Admin | Elevate For Humanity',
  description: 'Manage API keys for integrations.',
};

export default async function AdminApiKeysPage() {
  const auth = await requireRole(['admin', 'staff']);
  const supabase = await getAuthorizedAdminDataClient(auth);

  const { data: apiKeys, error: keysError } = await supabase
    .from('api_keys')
    .select('id, name, is_active, status, created_at, last_used_at')
    .order('created_at', { ascending: false });

  const { count: totalKeys, error: totalError } = await supabase
    .from('api_keys')
    .select('*', { count: 'exact', head: true });

  const { count: activeKeys, error: activeError } = await supabase
    .from('api_keys')
    .select('*', { count: 'exact', head: true })
    .eq('is_active', true);

  if (keysError || totalError || activeError) throw new Error('Api keys records could not load.');

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs items={[{ label: 'Admin', href: '/' }, { label: 'API Keys' }]} />
      </div>
      <div className="max-w-7xl mx-auto px-4 py-8">
        <ApiKeysClient
          apiKeys={apiKeys ?? []}
          totalKeys={totalKeys ?? 0}
          activeKeys={activeKeys ?? 0}
        />
      </div>
    </div>
  );
}
