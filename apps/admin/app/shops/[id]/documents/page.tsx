import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth/require-role';
import { createClient } from '@/lib/supabase/server';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Shop Documents | Admin',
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
  const entries = Object.entries(record).filter(([, v]) => typeof v !== 'object' || v === null || Array.isArray(v));
  const nested = Object.entries(record).filter(([, v]) => typeof v === 'object' && v !== null && !Array.isArray(v));
  return (
    <>
      <dl className="mt-6 grid gap-6 rounded-xl border border-slate-200 bg-white p-6 sm:grid-cols-2">
        {entries.map(([key, value]) => (
          <div key={key}>
            <dt className="text-sm font-medium text-slate-600">{fieldLabel(key)}</dt>
            <dd className="mt-1 break-words text-slate-950">{formatValue(value)}</dd>
          </div>
        ))}
      </dl>
      {nested.map(([key, value]) => (
        <section key={key} className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-950">{fieldLabel(key)}</h2>
          <pre className="mt-3 whitespace-pre-wrap break-words text-sm text-slate-700">{formatValue(value)}</pre>
        </section>
      ))}
    </>
  );
}

export default async function DetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireRole(['admin']);
  const supabase = await createClient();
  const { data: shop } = await supabase.from('shops').select('*').eq('id', id).maybeSingle();
  if (!shop) notFound();
  const { data: docs } = await supabase.from('shop_required_docs_status').select('*').eq('shop_id', id);
  if (!shop) notFound();
  const record = shop as Record<string, unknown>;
  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <Link href="/shops" className="inline-flex min-h-11 items-center font-semibold text-blue-700 hover:underline">
        Back to Shops
      </Link>
      <h1 className="mt-4 text-3xl font-bold text-slate-950">{String(shop.name ?? shop.business_name ?? 'Shop Documents')}</h1>
      <p className="mt-2 text-sm text-slate-600">Record {id}</p>
      <RecordFields record={record} />
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-950">Required Documents Status</h2>
        {(docs ?? []).length === 0 ? (
          <p className="mt-3 text-slate-600">No document status records for this shop.</p>
        ) : (
          <div className="mt-4 space-y-4">
            {(docs ?? []).map((doc: Record<string, unknown>, i: number) => (
              <RecordFields key={String(doc.id ?? i)} record={doc} />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
