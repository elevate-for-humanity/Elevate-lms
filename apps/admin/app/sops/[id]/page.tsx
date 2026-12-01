import { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth/require-role';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'SOP Details | Elevate Admin' };

export default async function SOPDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(['admin', 'staff']);
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const db = await getAuthorizedAdminDataClient(auth);
  const { data, error } = await db.from('staff_processes')
    .select('id,name,description,category,steps,created_by,updated_at').eq('id', id).maybeSingle();
  if (error) return <main className="p-6"><Link href="/sops">Back to procedures</Link><p role="alert">Operating procedure could not load.</p></main>;
  if (!data) notFound();
  return <main className="mx-auto max-w-4xl p-6">
    <Link href="/sops" className="underline">Back to procedures</Link>
    <h1 className="my-4 text-3xl font-bold">{data.name || 'Untitled recorded procedure'}</h1>
    <p>{data.category || 'Uncategorized'}</p>
    <p>Last updated: {data.updated_at ? new Date(data.updated_at).toLocaleString() : 'Not recorded'}</p>
    <p className="my-4 whitespace-pre-wrap">{data.description || 'No description recorded.'}</p>
    <h2 className="text-xl font-semibold">Recorded steps</h2>
    {data.steps ? <pre className="whitespace-pre-wrap rounded border p-4">{typeof data.steps === 'string' ? data.steps : JSON.stringify(data.steps, null, 2)}</pre> : <p>No steps recorded.</p>}
  </main>;
}
