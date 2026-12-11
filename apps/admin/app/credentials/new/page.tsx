import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import CredentialForm from '../CredentialForm';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';
export const revalidate = 60;
export const metadata: Metadata = {
  robots: { index: false }, title: 'New Credential | Admin' };

export default async function NewCredentialPage() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  const db = await requireAdminClient();

  // Guard against null user
  if (!user) redirect('/login');
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || !['admin', 'org_admin', 'staff'].includes(profile.role))
    redirect('/unauthorized');

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-3xl mx-auto px-4 py-8">
        <Breadcrumbs
          items={[
            { label: 'Admin', href: '/' },
            { label: 'Credential Registry', href: '/credentials' },
            { label: 'New Credential' },
          ]}
        />
        <h1 className="text-2xl font-bold text-slate-900 mt-6 mb-8">Add Credential</h1>
        <CredentialForm mode="create" />
      </div>
    </div>
  );
}
