import { redirect } from 'next/navigation';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard, DataTable, Cell, PlainCell, EmptyState, formatDate, StatusText } from '@/components/hub-operator/OperatorUi';
import { loadOperatorStudents } from '@/lib/hub-operator/operations';

export const dynamic = 'force-dynamic';

export default async function HubOperatorStudentsPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!contextHasActiveModule(ctx, 'students')) {
    return (
      <OperatorShell ctx={ctx} title="My students" activeHref="/hub-operator/students">
        <OperatorDenied message="The students module is not active for this dashboard. It appears here once Elizabeth grants it and the operator NDA is signed." />
      </OperatorShell>
    );
  }

  const students = await loadOperatorStudents(ctx.db, ctx.operatorId).catch(() => []);

  return (
    <OperatorShell
      ctx={ctx}
      title="My students"
      description="Rosters, progress and hours for the students in your scope — students you train as program holder and students assigned to you. No student dollar amounts or financial-aid applications are shown."
      activeHref="/hub-operator/students"
    >
      <SectionCard title="Students in scope">
        {students.length ? (
          <DataTable headers={['Student', 'Program', 'Status', 'Progress', 'Hours', 'Dates', 'Next action']}>
            {students.map((student) => (
              <tr key={student.id}>
                <Cell sub={student.email || undefined}>{student.name}</Cell>
                <PlainCell>
                  {student.programName ?? '—'}
                  <div className="text-xs text-slate-500">{student.scope === 'holder' ? 'Trained by you' : 'Assigned to you'}</div>
                </PlainCell>
                <PlainCell>{student.status ? <StatusText value={student.status} /> : '—'}</PlainCell>
                <PlainCell>{student.progress !== null ? `${student.progress}%` : '—'}</PlainCell>
                <PlainCell>{student.hours !== null ? student.hours.toLocaleString('en-US') : '—'}</PlainCell>
                <PlainCell>
                  {formatDate(student.startDate)} → {formatDate(student.endDate)}
                </PlainCell>
                <PlainCell>{student.nextRequiredAction ?? '—'}</PlainCell>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState>
            No students are in scope yet. Students appear here when they are enrolled under you as program holder or
            assigned to you.
          </EmptyState>
        )}
      </SectionCard>
    </OperatorShell>
  );
}
