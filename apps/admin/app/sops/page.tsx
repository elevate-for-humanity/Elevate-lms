import { Metadata } from 'next';
import Link from 'next/link';
import { requireRole } from '@/lib/auth/require-role';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'SOPs | Admin', description: 'Recorded operating procedures' };

export default async function SOPsPage() {
  const auth = await requireRole(['admin', 'staff']);
  const db = await getAuthorizedAdminDataClient(auth);
  const { data, error } = await db.from('staff_processes')
    .select('id,name,category,description,updated_at').order('name');
  return <main className="mx-auto max-w-7xl p-6">
    <h1 className="text-3xl font-bold">Standard Operating Procedures</h1>
    <p className="my-4">Recorded process documentation. Listing a procedure does not establish approval or compliance.</p>
    {error ? <p role="alert">Operating procedures could not load. No procedure status can be verified.</p> :
      !data?.length ? <p>No operating procedures recorded.</p> :
      <table className="w-full text-left"><thead><tr><th>Procedure</th><th>Category</th><th>Last updated</th></tr></thead>
      <tbody>{data.map(row => <tr key={row.id} className="border-b">
        <td className="py-4"><Link className="underline" href={`/sops/${row.id}`}>{row.name || 'Untitled recorded procedure'}</Link></td>
        <td>{row.category || 'Uncategorized'}</td><td>{row.updated_at ? new Date(row.updated_at).toLocaleDateString() : 'Not recorded'}</td>
      </tr>)}</tbody></table>}
  </main>;
}
