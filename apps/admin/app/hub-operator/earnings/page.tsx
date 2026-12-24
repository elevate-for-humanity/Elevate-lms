import { redirect } from 'next/navigation';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard, DataTable, Cell, PlainCell, EmptyState, formatDate, formatMoney, StatusText } from '@/components/hub-operator/OperatorUi';
import { syncOperatorEarnings, loadOperatorEarnings, computeEarningsTotals } from '@/lib/hub-operator/earnings';

export const dynamic = 'force-dynamic';

export default async function HubOperatorEarningsPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!contextHasActiveModule(ctx, 'earnings')) {
    return (
      <OperatorShell ctx={ctx} title="My earnings" activeHref="/hub-operator/earnings">
        <OperatorDenied message="The earnings module is not active for this dashboard. It appears here once Elizabeth grants it and the operator NDA is signed." />
      </OperatorShell>
    );
  }

  // Sync derives entries from the operator's own events. It is skipped in
  // the owner oversight view, which is render-only.
  if (!ctx.viewAs) await syncOperatorEarnings(ctx.db, ctx.operatorId).catch(() => undefined);
  const entries = await loadOperatorEarnings(ctx.db, ctx.operatorId).catch(() => []);
  const totals = computeEarningsTotals(entries);

  return (
    <OperatorShell
      ctx={ctx}
      title="My earnings"
      description="Your own pay ledger only: $500 per recruited student on an approved voucher, and $1,000 per student you train as program holder — half up front, half on completion. Paid markings are made from Elizabeth's finance side; this view is read-only."
      activeHref="/hub-operator/earnings"
    >
      <div className="space-y-5">
        <SectionCard title="Totals">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg bg-slate-50 px-3 py-3">
              <p className="text-2xl font-bold text-slate-900">{formatMoney(totals.earnedCents)}</p>
              <p className="mt-0.5 text-xs font-medium text-slate-500">Earned to date</p>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-3">
              <p className="text-2xl font-bold text-slate-900">{formatMoney(totals.paidCents)}</p>
              <p className="mt-0.5 text-xs font-medium text-slate-500">Paid to date</p>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-3">
              <p className="text-2xl font-bold text-slate-900">{formatMoney(totals.outstandingCents)}</p>
              <p className="mt-0.5 text-xs font-medium text-slate-500">Outstanding</p>
            </div>
          </div>
        </SectionCard>

        <SectionCard title="Entries">
          {entries.length ? (
            <DataTable headers={['Student', 'Event', 'Date', 'Amount', 'Status', 'Structure']}>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <Cell>{entry.studentName}</Cell>
                  <PlainCell>{entry.eventLabel}</PlainCell>
                  <PlainCell>{formatDate(entry.eventDate)}</PlainCell>
                  <PlainCell>{formatMoney(entry.amountCents)}</PlainCell>
                  <PlainCell>
                    <StatusText value={entry.status} />
                    {entry.status === 'paid' && entry.paidAt ? (
                      <div className="text-xs text-slate-500">Paid {formatDate(entry.paidAt)}</div>
                    ) : null}
                  </PlainCell>
                  <PlainCell>
                    {entry.kind === 'holder' && entry.upfront && entry.completion ? (
                      <span className="text-xs leading-5">
                        Up front {formatMoney(entry.upfront.amountCents)} — {entry.upfront.status}
                        <br />
                        On completion {formatMoney(entry.completion.amountCents)} — {entry.completion.status}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-500">Single recruiting entry</span>
                    )}
                  </PlainCell>
                </tr>
              ))}
            </DataTable>
          ) : (
            <EmptyState>
              No earnings entries yet. Entries appear here from your own events: a voucher approval for a student
              assigned to you, and each student enrolled under you as program holder. Nothing is entered by hand.
            </EmptyState>
          )}
        </SectionCard>
      </div>
    </OperatorShell>
  );
}
