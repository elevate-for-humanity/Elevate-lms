import Link from 'next/link';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { CreateQuickBooksInvoice } from './CreateQuickBooksInvoice';

export const dynamic = 'force-dynamic';
const money = (value: unknown) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(value || 0));

export default async function AdminBillingInvoicesPage() {
  await requireRole(['admin']);
  const db = await requireAdminClient();
  const invoices: Array<{
    id: string; provider: string; invoice_number: string | null; customer_email: string | null;
    customer_external_key: string; status: string; due_at: string | null; payment_url: string | null;
    paid_at: string | null; total_cents: number; provider_balance: unknown;
  }> = [];
  const seen = new Set<string>();
  let expected: number | null = null;
  let currentError = false;
  const pageSize = 500;
  do {
    const start = invoices.length;
    const { data, error, count } = await db.from('billing_invoices')
      .select('id,provider,invoice_number,customer_external_key,customer_email,total_cents,status,due_at,paid_at,payment_url,created_at,provider_balance:provider_payload->Balance', {count:'exact'})
      .order('created_at', {ascending:false}).order('id', {ascending:true})
      .range(start, start + pageSize - 1);
    if (error || count == null || !data || (expected !== null && count !== expected) ||
        data.length !== Math.min(pageSize, count - start)) {
      currentError = true;
      break;
    }
    expected = count;
    for (const row of data) {
      if (!row.id || seen.has(row.id)) { currentError = true; break; }
      seen.add(row.id);
      invoices.push(row);
    }
  } while (!currentError && invoices.length < expected);
  if (currentError) invoices.length = 0;
  const open = invoices.filter(row => ['pending', 'open', 'unpaid', 'overdue', 'past_due'].includes(row.status.toLowerCase()));
  const outstandingCents = open.reduce((sum, row) => {
    const value = row.provider_balance;
    const cents = row.provider === 'quickbooks'
      ? typeof value === 'number' ? Math.round(value * 100) : NaN
      : Number(row.total_cents);
    return Number.isSafeInteger(cents) && cents >= 0 && cents <= row.total_cents ? sum + cents : NaN;
  }, 0);
  const unavailable = currentError || !Number.isSafeInteger(outstandingCents);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">All invoices</h1>
          <p className="text-sm text-slate-600">
            Current provider invoices from the canonical Elevate billing ledger.
          </p>
        </div>
        <CreateQuickBooksInvoice />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border bg-white p-5">
          <p className="text-xs text-slate-500">Outstanding (last recorded balance)</p>
          <p className="text-2xl font-bold">{unavailable ? 'Unavailable' : money(outstandingCents / 100)}</p>
        </div>
        <div className="rounded-xl border bg-white p-5">
          <p className="text-xs text-slate-500">Open invoices</p>
          <p className="text-2xl font-bold">{currentError ? 'Unavailable' : open.length}</p>
        </div>
      </div>
      {unavailable ? (
        <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          Invoice totals are unavailable because the billing records could not be reconciled.
        </p>
      ) : null}
      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-4 py-3">Invoice</th>
              <th className="px-4 py-3">Provider</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Due</th>
              <th className="px-4 py-3 text-right">Amount</th>
              <th className="px-4 py-3 text-right">Payment</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {invoices.map((row) => (
              <tr key={`${row.provider}:${row.id}`}>
                <td className="px-4 py-3">
                  {row.payment_url ? (
                    <a
                      className="underline"
                      href={row.payment_url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {row.invoice_number || row.id.slice(0, 8)}
                    </a>
                  ) : (
                    row.invoice_number || row.id.slice(0, 8)
                  )}
                </td>
                <td className="px-4 py-3 capitalize">{row.provider}</td>
                <td className="px-4 py-3 text-xs">{row.customer_email || row.customer_external_key || 'Unassigned'}</td>
                <td className="px-4 py-3 capitalize">{row.status}</td>
                <td className="px-4 py-3">{row.due_at || '—'}</td>
                <td className="px-4 py-3 text-right font-bold">{money(row.total_cents / 100)}</td>
                <td className="px-4 py-3 text-right">
                  {row.payment_url &&
                  ['pending', 'open', 'unpaid', 'overdue', 'past_due'].includes(
                    String(row.status).toLowerCase(),
                  ) ? (
                    <a
                      href={row.payment_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex rounded-lg bg-slate-950 px-3 py-2 text-xs font-bold text-white"
                    >
                      Pay now
                    </a>
                  ) : row.paid_at || String(row.status).toLowerCase() === 'paid' ? (
                    <span className="text-xs font-bold text-emerald-700">Paid</span>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        New invoices are created through the current Elevate billing system.{' '}
        <Link href="/settings/payments" className="underline">
          Payment settings
        </Link>
      </p>
    </div>
  );
}
