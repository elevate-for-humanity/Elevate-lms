import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth/require-role';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'License Details | Elevate Admin' };

export default async function LicenseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(['admin', 'staff']);
  const { id } = await params;
  const db = await getAuthorizedAdminDataClient(auth);
  const { data: license, error } = await db.from('licenses')
    .select('id,company_name,admin_email,tier,plan_type,status,max_users,max_programs,expires_at,valid_until,created_at')
    .eq('id', id).maybeSingle();
  if (error) throw new Error('License details could not load.');
  if (!license) notFound();
  const expiry = license.expires_at ?? license.valid_until;
  const fields = [
    ['Organization', license.company_name ?? 'Not recorded'],
    ['Administrator email', license.admin_email ?? 'Not recorded'],
    ['Plan', license.plan_type ?? license.tier ?? 'Not recorded'],
    ['Status', license.status ?? 'Not recorded'],
    ['Maximum users', license.max_users ?? 'Not recorded'],
    ['Maximum programs', license.max_programs ?? 'Not recorded'],
    ['Expires', expiry ? new Date(expiry).toLocaleDateString() : 'Not recorded'],
    ['Created', license.created_at ? new Date(license.created_at).toLocaleDateString() : 'Not recorded'],
  ];
  return <main className="mx-auto max-w-3xl px-4 py-8">
    <Link href="/licenses" className="text-blue-700 underline">Back to licenses</Link>
    <h1 className="mt-4 text-2xl font-bold">License details</h1>
    <p className="mt-2 text-sm text-slate-600">Recorded license information. A saved status does not verify billing or customer access.</p>
    <dl className="mt-6 divide-y rounded-xl border bg-white px-5">
      {fields.map(([label, value]) => <div key={String(label)} className="grid gap-1 py-4 sm:grid-cols-2">
        <dt className="font-semibold">{label}</dt><dd>{String(value)}</dd>
      </div>)}
    </dl>
  </main>;
}
