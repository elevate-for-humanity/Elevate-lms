import { redirect } from 'next/navigation';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard } from '@/components/hub-operator/OperatorUi';
import { ProvidersManager } from '@/components/hub-operator/HubManagers';
import { loadHubAdminData } from '@/lib/hub-operator/operations';

export const dynamic = 'force-dynamic';

export default async function HubOperatorProvidersPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!contextHasActiveModule(ctx, 'hub_operations')) {
    return (
      <OperatorShell ctx={ctx} title="Providers & availability" activeHref="/hub-operator/providers">
        <OperatorDenied message="Hub operations is not active for this dashboard. It appears here once Elizabeth grants it and the operator NDA is signed." />
      </OperatorShell>
    );
  }

  const data = await loadHubAdminData(ctx.db).catch(() => null);

  return (
    <OperatorShell
      ctx={ctx}
      title="Providers & availability"
      description="Hub providers, the services each one offers, and their weekly availability windows. Each provider sets their own windows — an empty schedule is a valid state."
      activeHref="/hub-operator/providers"
    >
      <SectionCard title="Hub providers">
        {data ? (
          <ProvidersManager providers={data.providers} services={data.services} readOnly={ctx.viewAs} />
        ) : (
          <p className="text-sm text-slate-600">Provider data is unavailable right now.</p>
        )}
      </SectionCard>
    </OperatorShell>
  );
}
