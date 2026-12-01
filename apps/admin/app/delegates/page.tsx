import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  alternates: { canonical: 'https://admin.elevateforhumanity.org/delegates' },
  title: 'Delegates Management | Elevate For Humanity',
  description: 'Manage delegate access and permissions.',
};

export default async function DelegatesPage() {
  await requireRole(['admin']);
  const supabase = await requireAdminClient();

  const { data: rawDelegates, error } = await supabase
    .from('delegates')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error('Delegate records could not load.');

  // Hydrate profiles separately (user_id has no FK to profiles)
  const delegateUserIds = [
    ...new Set((rawDelegates ?? []).map((d: any) => d.user_id).filter(Boolean)),
  ];
  const { data: delegateProfiles, error: profileError } = delegateUserIds.length
    ? await supabase.from('profiles').select('id, full_name, email').in('id', delegateUserIds)
    : { data: [], error: null };
  if (profileError) throw new Error('Delegate profiles could not load.');
  const delegateProfileMap = Object.fromEntries(
    (delegateProfiles ?? []).map((p: any) => [p.id, p]),
  );
  const delegates = (rawDelegates ?? []).map((d: any) => ({
    ...d,
    profiles: delegateProfileMap[d.user_id] ?? null,
  }));

  return (
    <div className="min-h-screen bg-white">
      {/* Hero Image */}
      <div className="max-w-7xl mx-auto px-4 py-8">
        <div className="mb-8">
          <nav className="text-sm mb-4">
            <ol className="flex items-center space-x-2 text-slate-700">
              <li>
                <Link href="/" className="hover:text-primary">
                  Admin
                </Link>
              </li>
              <li>/</li>
              <li className="text-slate-900 font-medium">Delegates</li>
            </ol>
          </nav>
          <div className="flex justify-between items-center">
            <div>
              <h1 className="text-3xl font-bold text-slate-900">Delegates</h1>
              <p className="text-slate-700 mt-2">Manage users with delegated access</p>
            </div>
            <button disabled aria-describedby="delegate-access-unavailable" className="cursor-not-allowed rounded-lg bg-slate-200 px-4 py-2 text-slate-600">
              Add Delegate
            </button>
          </div>
        </div>

        <p id="delegate-access-unavailable" role="status" className="mb-4 text-sm text-amber-900">
          Delegate access changes are unavailable here because no authorized add or remove workflow is connected. Existing access is unchanged.
        </p>
        <div className="bg-white rounded-lg shadow-sm border">
          <div className="divide-y">
            {delegates && delegates.length > 0 ? (
              delegates.map((delegate: any) => (
                <div
                  key={delegate.id}
                  className="p-4 flex items-center justify-between hover:bg-slate-50"
                >
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 bg-brand-blue-100 rounded-full flex items-center justify-center">
                      <span className="text-brand-blue-600 font-medium">
                        {(delegate.profiles?.full_name || 'U')[0]}
                      </span>
                    </div>
                    <div>
                      <p className="font-medium">{delegate.profiles?.full_name || 'Unknown'}</p>
                      <p className="text-sm text-slate-700">{delegate.profiles?.email}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="px-2 py-1 bg-brand-blue-100 text-brand-blue-800 rounded-full text-xs">
                      {delegate.role || 'delegate'}
                    </span>
                    <button disabled aria-describedby="delegate-access-unavailable" className="cursor-not-allowed text-sm text-slate-500">
                      Remove
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <div className="p-8 text-center text-slate-700">No delegates configured</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
