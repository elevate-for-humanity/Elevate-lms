import { redirect } from 'next/navigation';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard, DataTable, Cell, PlainCell, EmptyState, formatDate, StatusText } from '@/components/hub-operator/OperatorUi';
import { loadOperatorHolders } from '@/lib/hub-operator/operations';

export const dynamic = 'force-dynamic';

export default async function HubOperatorHoldersPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!contextHasActiveModule(ctx, 'program_holders')) {
    return (
      <OperatorShell ctx={ctx} title="Program holders" activeHref="/hub-operator/holders">
        <OperatorDenied message="The program holders module is not active for this dashboard. It appears here once Elizabeth grants it and the operator NDA is signed." />
      </OperatorShell>
    );
  }

  const holders = await loadOperatorHolders(ctx.db).catch(() => []);

  return (
    <OperatorShell
      ctx={ctx}
      title="Program holders"
      description="Platform-wide holder monitoring: agreement state, weekly checklists, milestone and progress reporting, and student progress — so every holder is doing what they are supposed to do. Holder pay terms are never shown."
      activeHref="/hub-operator/holders"
    >
      <SectionCard title="All program holders">
        {holders.length ? (
          <DataTable headers={['Holder', 'Status', 'Students', 'Progress', 'Weekly checklist', 'Milestones', 'Progress reports', 'Syllabus']}>
            {holders.map((holder) => (
              <tr key={holder.id}>
                <Cell sub={[holder.contactName, holder.contactEmail, holder.contactPhone].filter(Boolean).join(' · ') || undefined}>
                  {holder.name}
                </Cell>
                <PlainCell>
                  {holder.status ? <StatusText value={holder.status} /> : '—'}
                  <div className="text-xs text-slate-500">
                    MOU {holder.mouSigned ? 'signed' : holder.mouStatus ?? 'not signed'}
                    {holder.approvedAt ? ` · approved ${formatDate(holder.approvedAt)}` : ''}
                  </div>
                </PlainCell>
                <PlainCell>
                  {holder.activeEnrollments} active · {holder.completedEnrollments} completed
                  <div className="text-xs text-slate-500">{holder.enrollments} total · {holder.totalHours.toLocaleString('en-US')} hours</div>
                </PlainCell>
                <PlainCell>{holder.averageProgress !== null ? `${holder.averageProgress}% average` : 'No progress recorded'}</PlainCell>
                <PlainCell>
                  {holder.checklistTotal ? `${holder.checklistDone} of ${holder.checklistTotal} done` : 'No checklist items'}
                  {holder.latestChecklistWeek ? <div className="text-xs text-slate-500">week of {formatDate(holder.latestChecklistWeek)}</div> : null}
                </PlainCell>
                <PlainCell>{holder.milestonesTotal ? `${holder.milestonesDone} of ${holder.milestonesTotal} complete` : 'None recorded'}</PlainCell>
                <PlainCell>
                  {holder.progressReports ? `${holder.progressReports}` : 'None'}
                  {holder.latestProgressReportAt ? <div className="text-xs text-slate-500">latest {formatDate(holder.latestProgressReportAt)}</div> : null}
                </PlainCell>
                <PlainCell>{holder.syllabi ? `${holder.syllabiUploaded} of ${holder.syllabi} uploaded` : 'None on file'}</PlainCell>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState>No program holders are on record yet.</EmptyState>
        )}
      </SectionCard>
    </OperatorShell>
  );
}
