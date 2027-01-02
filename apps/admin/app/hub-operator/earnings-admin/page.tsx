import type { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { computeEarningsTotals } from '@/lib/hub-operator/earnings';
import MarkEarningPaidButton from './MarkEarningPaidButton';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  robots: { index: false },
  title: 'Operator Earnings — Finance | Admin',
};

function formatMoney(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * Finance side of the hub-operator ledger (Elizabeth's side by design):
 * every operator's earnings entries in one list, with the mark-paid action
 * the operator's own read-only earnings page must never host. Marking paid
 * goes through POST /api/admin/hub-operator/earnings/[id]/paid, which is
 * grant-admin guarded; this page only renders for admin roles and the route
 * remains the enforcing boundary.
 */
export default async function OperatorEarningsAdminPage() {
  await requireRole(['admin', 'super_admin']);
  const db = await requireAdminClient();

  const { data: rows, error } = await db
    .from('operator_earnings_entries')
    .select('id, operator_user_id, kind, student_name, event_label, event_date, amount_cents, status, paid_at, metadata')
    .order('event_date', { ascending: false });

  const entries = rows ?? [];
  const operatorIds = [...new Set(entries.map((r: any) => r.operator_user_id).filter(Boolean))];
  const { data: profiles } = operatorIds.length
    ? await db.from('profiles').select('id, full_name, email').in('id', operatorIds)
    : { data: [] as any[] };
  const profileMap = Object.fromEntries((profiles ?? []).map((p: any) => [p.id, p]));

  const totals = computeEarningsTotals(
    entries.map((r: any) => ({ amountCents: r.amount_cents, status: r.status })),
  );

  return (
    <div className="mx-auto max-w-6xl p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Operator Earnings — Finance</h1>
        <p className="mt-1 text-sm text-slate-500">
          Every hub operator&apos;s pay ledger in one place: $500 per recruited student on an approved
          voucher, $1,000 per student trained as program holder — half up front, half on completion.
          Marking an entry paid records the payment here; the operator&apos;s own earnings view stays read-only.
        </p>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-4">
          <p className="text-2xl font-bold text-slate-900">{formatMoney(totals.earnedCents)}</p>
          <p className="mt-0.5 text-xs font-medium text-slate-500">Earned to date</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-4">
          <p className="text-2xl font-bold text-slate-900">{formatMoney(totals.paidCents)}</p>
          <p className="mt-0.5 text-xs font-medium text-slate-500">Paid to date</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-4">
          <p className="text-2xl font-bold text-slate-900">{formatMoney(totals.outstandingCents)}</p>
          <p className="mt-0.5 text-xs font-medium text-slate-500">Outstanding</p>
        </div>
      </div>

      {error && (
        <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          Earnings are unavailable right now.
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200">
        {!entries.length ? (
          <p className="px-6 py-12 text-center text-sm text-slate-500">
            No operator earnings entries yet. Entries appear here as vouchers are approved and holder
            training milestones are recorded.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Operator</th>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Student / Event</th>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Date</th>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Amount</th>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Status</th>
                <th className="px-6 py-3 text-right font-medium text-slate-600">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {entries.map((entry: any) => {
                const operator = profileMap[entry.operator_user_id];
                const halves = [
                  entry.metadata?.upfront ? `Up front ${formatMoney(entry.metadata.upfront.amountCents ?? 0)}` : null,
                  entry.metadata?.completion ? `Completion ${formatMoney(entry.metadata.completion.amountCents ?? 0)}` : null,
                ].filter(Boolean);
                return (
                  <tr key={entry.id}>
                    <td className="px-6 py-3">
                      <p className="font-medium text-slate-900">{operator?.full_name ?? 'Operator'}</p>
                      <p className="text-xs text-slate-500">{operator?.email ?? entry.operator_user_id?.slice(0, 8)}</p>
                    </td>
                    <td className="px-6 py-3">
                      <p className="text-slate-900">{entry.student_name}</p>
                      <p className="text-xs text-slate-500">
                        {entry.event_label} · {entry.kind}
                        {halves.length ? ` · ${halves.join(' / ')}` : ''}
                      </p>
                    </td>
                    <td className="px-6 py-3 text-slate-600">{formatDate(entry.event_date)}</td>
                    <td className="px-6 py-3 font-medium text-slate-900">{formatMoney(entry.amount_cents)}</td>
                    <td className="px-6 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          entry.status === 'paid'
                            ? 'bg-emerald-100 text-emerald-700'
                            : entry.status === 'payable'
                              ? 'bg-amber-100 text-amber-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {entry.status}
                      </span>
                      {entry.status === 'paid' && entry.paid_at && (
                        <p className="mt-0.5 text-xs text-slate-400">{formatDate(entry.paid_at)}</p>
                      )}
                    </td>
                    <td className="px-6 py-3 text-right">
                      {entry.status !== 'paid' ? (
                        <MarkEarningPaidButton
                          entryId={entry.id}
                          amountLabel={formatMoney(entry.amount_cents)}
                          studentName={entry.student_name}
                        />
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
