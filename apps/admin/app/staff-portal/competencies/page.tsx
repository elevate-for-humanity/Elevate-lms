import Link from 'next/link';
import { requireStaffPortalAccess } from '@/lib/staff-portal/access';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';

export const dynamic = 'force-dynamic';

export default async function StaffCompetenciesPage() {
  const auth = await requireStaffPortalAccess();
  const db = await getAuthorizedAdminDataClient(auth);
  const { data, error, count } = await db.from('competency_signoffs')
    .select('id,apprentice_id,competency_name,status,signed_off_by,created_at', { count: 'exact' })
    .order('created_at', { ascending: false }).limit(100);
  return <main className="mx-auto max-w-6xl p-6">
    <Link className="underline" href="/staff-portal/dashboard">Staff dashboard</Link>
    <h1 className="my-4 text-2xl font-bold">Competency Sign-Offs</h1>
    <p>Recorded sign-offs visible to your authorized account. Required competency totals and completion percentages are not inferred from these records.</p>
    {error ? <p role="alert" className="my-4">Competency records could not load. Progress and pending counts are unavailable.</p> : <>
      <p className="my-4">{count ?? data?.length ?? 0} recorded sign-offs; showing at most 100.</p>
      {!data?.length ? <p>No competency sign-offs recorded in your authorized view.</p> :
        <table className="w-full text-left"><thead><tr><th>Apprentice record</th><th>Competency</th><th>Status</th><th>Recorded</th></tr></thead>
        <tbody>{data.map(row => <tr key={row.id} className="border-b"><td className="py-3">{row.apprentice_id || 'Not linked'}</td><td>{row.competency_name || 'Not recorded'}</td><td>{row.status || 'Not recorded'}</td><td>{row.created_at ? new Date(row.created_at).toLocaleDateString() : 'Not recorded'}</td></tr>)}</tbody></table>}
    </>}
  </main>;
}
