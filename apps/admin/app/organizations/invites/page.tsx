import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import OrgInvitesClient from './OrgInvitesClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Organization Invites | Admin | Elevate For Humanity',
  description: 'Invite people into partner organizations by email.',
};

export default async function OrganizationInvitesPage() {
  await requireRole(['admin', 'staff']);
  const db = await requireAdminClient();

  const { data: organizations } = await db
    .from('organizations')
    .select('id, name')
    .eq('is_active', true)
    .order('name');

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-7xl px-4 py-10">
        <Breadcrumbs
          items={[
            { label: 'Admin', href: '/' },
            { label: 'Partners', href: '/partners' },
            { label: 'Organization Invites' },
          ]}
        />
        <h1 className="mt-6 text-3xl font-bold text-slate-900">Organization Invites</h1>
        <p className="mt-2 max-w-2xl text-slate-600">
          Invite a person into an organization by email. They get a link, sign in, and land in the
          organization with the role you choose. Sending the same invite twice never sends a second
          email — a pending invite is returned instead.
        </p>
        <div className="mt-8">
          <OrgInvitesClient organizations={organizations ?? []} />
        </div>
      </div>
    </div>
  );
}
