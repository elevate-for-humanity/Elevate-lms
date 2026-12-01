import Link from 'next/link';
import { requireStaffPortalAccess } from '@/lib/staff-portal/access';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';

export const dynamic = 'force-dynamic';

export default async function ReportsPage() {
  const auth = await requireStaffPortalAccess();
  const db = await getAuthorizedAdminDataClient(auth);
  const { data, count, error } = await db.from('apprentice_weekly_reports')
    .select('id,placement_id,week_start,week_end,hours_total,status,submitted_at', { count: 'exact' })
    .order('week_start', { ascending: false }).limit(100);
  return <main className="mx-auto max-w-6xl p-6">
    <Link className="underline" href="/staff-portal/dashboard">Staff dashboard</Link>
    <h1 className="my-4 text-2xl font-bold">Reports & Analytics</h1>
    <p>Recorded apprentice weekly reports visible to your authorized account. These records are not generated PDF downloads.</p>
    <p className="my-4"><Link className="underline" href="/staff-portal/attendance/export">Open attendance export</Link></p>
    {error ? <p role="alert">Weekly reports could not load. Report counts are unavailable.</p> : <>
      <p>{count ?? data?.length ?? 0} recorded reports; showing at most 100.</p>
      {!data?.length ? <p>No weekly reports recorded in your authorized view.</p> :
        <table className="w-full text-left"><thead><tr><th>Placement</th><th>Week</th><th>Reported hours</th><th>Status</th><th>Submitted</th></tr></thead>
        <tbody>{data.map(row => <tr key={row.id} className="border-b"><td className="py-3">{row.placement_id || 'Not linked'}</td><td>{row.week_start || 'Not recorded'} – {row.week_end || 'Not recorded'}</td><td>{row.hours_total ?? 'Not recorded'}</td><td>{row.status || 'Not recorded'}</td><td>{row.submitted_at ? new Date(row.submitted_at).toLocaleString() : 'Not recorded'}</td></tr>)}</tbody></table>}
    </>}
  </main>;
}
