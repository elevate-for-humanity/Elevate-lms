import Link from 'next/link';
import { requireStaffPortalAccess } from '@/lib/staff-portal/access';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';

export const dynamic = 'force-dynamic';

export default async function StaffHoursPage() {
  const auth = await requireStaffPortalAccess();
  const db = await getAuthorizedAdminDataClient(auth);
  const { data, count, error } = await db.from('hour_entries')
    .select('id,user_id,work_date,hours_claimed,accepted_hours,status,notes', { count: 'exact' })
    .order('work_date', { ascending: false }).limit(100);
  return <main className="mx-auto max-w-6xl p-6">
    <Link className="underline" href="/staff-portal/dashboard">Staff dashboard</Link>
    <h1 className="my-4 text-2xl font-bold">Hours & Attendance</h1>
    <p>Recent apprentice hour entries visible to your authorized account. Claimed and accepted hours remain distinct; no weekly trend is inferred from this sample.</p>
    {error ? <p role="alert" className="my-4">Hour records could not load. Totals and approval status are unavailable.</p> : <>
      <p className="my-4">{count ?? data?.length ?? 0} recorded entries; showing at most 100.</p>
      {!data?.length ? <p>No hour entries recorded in your authorized view.</p> :
        <table className="w-full text-left"><thead><tr><th>Learner record</th><th>Work date</th><th>Claimed hours</th><th>Accepted hours</th><th>Status</th></tr></thead>
        <tbody>{data.map(row => <tr key={row.id} className="border-b"><td className="py-3">{row.user_id || 'Not linked'}</td><td>{row.work_date || 'Not recorded'}</td><td>{row.hours_claimed ?? 'Not recorded'}</td><td>{row.accepted_hours ?? 'Not recorded'}</td><td>{row.status || 'Not recorded'}</td></tr>)}</tbody></table>}
    </>}
  </main>;
}
