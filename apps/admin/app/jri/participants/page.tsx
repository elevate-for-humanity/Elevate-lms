import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';
import Link from 'next/link';
import { User, ArrowLeft, Search } from 'lucide-react';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Job Ready Indy Participants | Elevate For Humanity',
};

export default async function JRIParticipantsPage() {
  const auth = await requireRole(['admin']);
  const supabase = await getAuthorizedAdminDataClient(auth);

  const { data: participants, error, count } = await supabase
    .from('jri_participants')
    .select(
      'id,user_id,program,status,enrolled_at,employment_status',
      { count: 'exact' },
    )
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) throw new Error('JRI participant records could not load.');
  const userIds = [...new Set((participants ?? []).map(row => row.user_id).filter(Boolean))];
  const { data: profiles, error: profileError } = userIds.length
    ? await supabase.from('profiles').select('id,full_name,email').in('id', userIds)
    : { data: [], error: null };
  if (profileError) throw new Error('JRI participant identities could not load.');
  const profileById = new Map((profiles ?? []).map(row => [row.id, row]));

  const statusBadge: Record<string, string> = {
    active: 'bg-green-100 text-green-700',
    completed: 'bg-brand-blue-100 text-brand-blue-700',
    pending: 'bg-yellow-100 text-yellow-700',
    withdrawn: 'bg-red-100 text-red-700',
  };

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-7xl mx-auto px-4 py-8">
        <div className="mb-8">
          <Breadcrumbs
            items={[
              { label: 'Admin', href: '/' },
              { label: 'Job Ready Indy', href: '/jri' },
              { label: 'Participants' },
            ]}
          />
          <div className="flex justify-between items-center mt-4">
            <div>
              <h1 className="text-3xl font-bold text-slate-900">Job Ready Indy Participants</h1>
              <p className="text-slate-700 mt-1">{participants?.length ?? 0} shown · {count ?? 'unavailable'} total participants</p>
            </div>
            <Link
              href="/jri/participants/new"
              className="bg-brand-blue-600 text-white px-4 py-2 rounded-lg hover:bg-brand-blue-700 text-sm font-medium"
            >
              Add Participant
            </Link>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm border overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 text-xs font-medium text-slate-700 uppercase">
                  Participant
                </th>
                <th className="text-left px-4 py-3 text-xs font-medium text-slate-700 uppercase">
                  Program
                </th>
                <th className="text-left px-4 py-3 text-xs font-medium text-slate-700 uppercase">
                  Status
                </th>
                <th className="text-left px-4 py-3 text-xs font-medium text-slate-700 uppercase">
                  Employment
                </th>
                <th className="text-left px-4 py-3 text-xs font-medium text-slate-700 uppercase">
                  Enrolled
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {participants && participants.length > 0 ? (
                participants.map((p: any) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 bg-brand-blue-100 rounded-full flex items-center justify-center">
                          <User className="w-4 h-4 text-brand-blue-600" />
                        </div>
                        <div>
                          <p className="font-medium text-slate-900">
                            {profileById.get(p.user_id)?.full_name || `Participant ${p.id}`}
                          </p>
                          <p className="text-xs text-slate-700">{profileById.get(p.user_id)?.email || '—'}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{p.program || '—'}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs px-2 py-1 rounded-full capitalize ${statusBadge[p.status] || 'bg-slate-100 text-slate-700'}`}
                      >
                        {p.status || 'pending'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs px-2 py-1 rounded-full capitalize ${p.employment_status === 'employed' ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-700'}`}
                      >
                        {p.employment_status || '—'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700 text-xs">
                      {p.enrolled_at ? new Date(p.enrolled_at).toLocaleDateString() : '—'}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center text-slate-700">
                    No participants yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
