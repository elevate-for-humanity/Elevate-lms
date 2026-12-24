import { redirect } from 'next/navigation';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard, DataTable, Cell, PlainCell, EmptyState, formatDate, StatusText } from '@/components/hub-operator/OperatorUi';
import { loadOperatorVoucherEvents } from '@/lib/hub-operator/operations';

export const dynamic = 'force-dynamic';

export default async function HubOperatorVouchersPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!contextHasActiveModule(ctx, 'vouchers')) {
    return (
      <OperatorShell ctx={ctx} title="Vouchers" activeHref="/hub-operator/vouchers">
        <OperatorDenied message="The vouchers module is not active for this dashboard. It appears here once Elizabeth grants it and the operator NDA is signed." />
      </OperatorShell>
    );
  }

  const events = await loadOperatorVoucherEvents(ctx.db).catch(() => []);

  return (
    <OperatorShell
      ctx={ctx}
      title="Vouchers"
      description="Voucher approvals as events, with each student's start and end dates. Voucher dollar amounts are never shown in this dashboard."
      activeHref="/hub-operator/vouchers"
    >
      <SectionCard title="Voucher approval events">
        {events.length ? (
          <DataTable headers={['Student', 'Program', 'Voucher approved', 'Agreement', 'Starts', 'Ends', 'Status']}>
            {events.map((event) => (
              <tr key={event.id}>
                <Cell sub={event.studentEmail || undefined}>{event.studentName}</Cell>
                <PlainCell>{event.programName ?? '—'}</PlainCell>
                <PlainCell>{formatDate(event.voucherApprovedAt)}</PlainCell>
                <PlainCell>{event.agreementSigned ? 'Signed' : 'Not signed'}</PlainCell>
                <PlainCell>{formatDate(event.startDate)}</PlainCell>
                <PlainCell>{formatDate(event.endDate)}</PlainCell>
                <PlainCell>{event.status ? <StatusText value={event.status} /> : '—'}</PlainCell>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState>No voucher approvals have been recorded yet. When a voucher is approved for a student, the event appears here with the student's start and end dates.</EmptyState>
        )}
      </SectionCard>
    </OperatorShell>
  );
}
