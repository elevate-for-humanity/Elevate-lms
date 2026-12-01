import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth/require-role';
import { ADMIN_ROLES } from '@/lib/rbac/role-matrix';
import { getAuthorizedAdminDataClient, assertAdminDataAvailable } from '@/lib/admin/authorized-data-client';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Deal Details | CRM | Admin',
  robots: { index: false, follow: false },
};

export default async function DealDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(ADMIN_ROLES);
  const { id } = await params;
  const db = await getAuthorizedAdminDataClient(auth);
  const result = await db.from('crm_deals')
    .select('id,title,company_name,stage,value,probability,expected_close_date,notes,created_at,updated_at,closed_at')
    .eq('id', id)
    .maybeSingle();
  assertAdminDataAvailable([result], 'Deal details');
  if (!result.data) notFound();
  const deal = result.data;
  const value = deal.value == null ? null : Number(deal.value);
  const money = value != null && Number.isFinite(value)
    ? value.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
    : 'Not recorded';
  const timestamp = (input: string | null) => {
    if (!input) return 'Not recorded';
    const date = new Date(input);
    return Number.isFinite(date.getTime())
      ? date.toLocaleString('en-US', { timeZone: 'America/New_York', timeZoneName: 'short' })
      : 'Unavailable';
  };
  const fields = [
    ['Company', deal.company_name || 'Not recorded'],
    ['Stage', deal.stage || 'Not recorded'],
    ['Value', money],
    ['Probability', deal.probability == null ? 'Not recorded' : `${deal.probability}%`],
    ['Expected close date', deal.expected_close_date || 'Not recorded'],
    ['Created', timestamp(deal.created_at)],
    ['Updated', timestamp(deal.updated_at)],
    ['Closed', timestamp(deal.closed_at)],
  ];
  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <Link href="/crm/deals" className="inline-flex min-h-11 items-center font-semibold text-blue-700 hover:underline">
        Back to Deals
      </Link>
      <h1 className="mt-4 text-3xl font-bold text-slate-950">{deal.title}</h1>
      <p className="mt-2 text-sm text-slate-600">Deal record {deal.id}</p>
      <dl className="mt-6 grid gap-6 rounded-xl border border-slate-200 bg-white p-6 sm:grid-cols-2">
        {fields.map(([label, content]) => (
          <div key={label}>
            <dt className="text-sm font-medium text-slate-600">{label}</dt>
            <dd className="mt-1 break-words text-slate-950">{content}</dd>
          </div>
        ))}
      </dl>
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-6" aria-labelledby="deal-notes-title">
        <h2 id="deal-notes-title" className="text-lg font-semibold text-slate-950">Notes</h2>
        <p className="mt-3 whitespace-pre-wrap break-words text-slate-700">{deal.notes || 'No notes recorded.'}</p>
      </section>
    </main>
  );
}
