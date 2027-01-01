import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Past Performance Record | Submissions OS | Admin',
  robots: { index: false, follow: false },
};

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '\u2014';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  return String(value);
}
function fieldLabel(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
function RecordFields({ record }: { record: Record<string, unknown> }) {
  const entries = Object.entries(record);
  return (
    <dl className="mt-6 grid gap-6 rounded-xl border border-slate-200 bg-white p-6 sm:grid-cols-2">
      {entries.map(([key, value]) => (
        <div key={key}>
          <dt className="text-sm font-medium text-slate-600">{fieldLabel(key)}</dt>
          <dd className="mt-1 whitespace-pre-wrap break-words text-slate-950">{formatValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function DetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  const db = await requireAdminClient();
  if (!db) notFound();
  if (!user) redirect('/login');
  const { data: profile } = await db
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || !['admin', 'staff'].includes(profile.role)) redirect('/');
  const { data: org } = await db
    .from('sos_organizations')
    .select('*')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  const query = db.from('sos_past_performance').select('*').eq('id', id);
  const { data: rec } = org ? await query.eq('organization_id', org.id).maybeSingle() : await query.maybeSingle();
  if (!rec) notFound();
  const record = rec as Record<string, unknown>;
  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <Link href="/submissions/past-performance" className="inline-flex min-h-11 items-center font-semibold text-blue-700 hover:underline">
        Back to Past Performance
      </Link>
      <h1 className="mt-4 text-3xl font-bold text-slate-950">Past Performance Record</h1>
      <p className="mt-2 text-sm text-slate-600">Record {id}</p>
      <RecordFields record={record} />
      {org ? (
        <section className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-950">Organization</h2>
          <RecordFields record={org as Record<string, unknown>} />
        </section>
      ) : null}
    </main>
  );
}
