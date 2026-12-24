import { redirect } from 'next/navigation';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard } from '@/components/hub-operator/OperatorUi';
import { ServicesManager } from '@/components/hub-operator/HubManagers';
import { loadHubAdminData } from '@/lib/hub-operator/operations';

export const dynamic = 'force-dynamic';

export default async function HubOperatorServicesPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!contextHasActiveModule(ctx, 'hub_operations')) {
    return (
      <OperatorShell ctx={ctx} title="Services" activeHref="/hub-operator/services">
        <OperatorDenied message="Hub operations is not active for this dashboard. It appears here once Elizabeth grants it and the operator NDA is signed." />
      </OperatorShell>
    );
  }

  const data = await loadHubAdminData(ctx.db).catch(() => null);

  return (
    <OperatorShell
      ctx={ctx}
      title="Services"
      description="Hub services — including barber services — with their real durations and prices, exactly as entered."
      activeHref="/hub-operator/services"
    >
      <SectionCard title="Hub services">
        {data ? (
          <ServicesManager services={data.services} readOnly={ctx.viewAs} />
        ) : (
          <p className="text-sm text-slate-600">Service data is unavailable right now.</p>
        )}
      </SectionCard>
    </OperatorShell>
  );
}
