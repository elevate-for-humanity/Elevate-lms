import { redirect } from 'next/navigation';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard, DataTable, Cell, PlainCell, EmptyState, formatDate, StatusText } from '@/components/hub-operator/OperatorUi';
import { loadOperatorApplications } from '@/lib/hub-operator/operations';

export const dynamic = 'force-dynamic';

export default async function HubOperatorApplicationsPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!contextHasActiveModule(ctx, 'applications')) {
    return (
      <OperatorShell ctx={ctx} title="Applications" activeHref="/hub-operator/applications">
        <OperatorDenied message="The applications module is not active for this dashboard. It appears here once Elizabeth grants it and the operator NDA is signed." />
      </OperatorShell>
    );
  }

  const applications = await loadOperatorApplications(ctx.db).catch(() => []);

  return (
    <OperatorShell
      ctx={ctx}
      title="Applications"
      description="Every application coming in, platform-wide — full contact and program information for follow-up, so no applicant is left behind. Funding is shown as status and pathway only, never amounts or financial-aid application detail."
      activeHref="/hub-operator/applications"
    >
      <SectionCard title="Latest applications">
        {applications.length ? (
          <DataTable headers={['Applicant', 'Program', 'Status', 'Funding', 'Next step', 'Received']}>
            {applications.map((application) => (
              <tr key={application.id}>
                <Cell sub={[application.email, application.phone, application.location].filter(Boolean).join(' · ') || undefined}>
                  {application.name}
                </Cell>
                <PlainCell>{application.program ?? '—'}</PlainCell>
                <PlainCell>
                  <StatusText value={application.status} />
                  {application.source ? <div className="text-xs text-slate-500">via {application.source}</div> : null}
                </PlainCell>
                <PlainCell>
                  {application.fundingStatus ?? '—'}
                  {application.fundingPathway ? <div className="text-xs text-slate-500">{application.fundingPathway}</div> : null}
                </PlainCell>
                <PlainCell>
                  {application.nextStep ?? '—'}
                  {application.nextStepDueDate ? <div className="text-xs text-slate-500">due {formatDate(application.nextStepDueDate)}</div> : null}
                </PlainCell>
                <PlainCell>{formatDate(application.createdAt)}</PlainCell>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState>No applications found. New applications across the platform appear here as they come in.</EmptyState>
        )}
      </SectionCard>
    </OperatorShell>
  );
}
