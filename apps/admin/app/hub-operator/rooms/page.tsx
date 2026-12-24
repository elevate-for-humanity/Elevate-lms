import { redirect } from 'next/navigation';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard } from '@/components/hub-operator/OperatorUi';
import { RoomsManager } from '@/components/hub-operator/HubManagers';
import { loadHubAdminData } from '@/lib/hub-operator/operations';

export const dynamic = 'force-dynamic';

export default async function HubOperatorRoomsPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!contextHasActiveModule(ctx, 'hub_operations')) {
    return (
      <OperatorShell ctx={ctx} title="Rooms" activeHref="/hub-operator/rooms">
        <OperatorDenied message="Hub operations is not active for this dashboard. It appears here once Elizabeth grants it and the operator NDA is signed." />
      </OperatorShell>
    );
  }

  const data = await loadHubAdminData(ctx.db).catch(() => null);

  return (
    <OperatorShell
      ctx={ctx}
      title="Rooms"
      description="The Prestige Elevation Hub's bookable rooms — names, rates, amenities, photos and active state, exactly as entered. Nothing is pre-filled."
      activeHref="/hub-operator/rooms"
    >
      <SectionCard title="Hub rooms">
        {data ? (
          <RoomsManager rooms={data.rooms} readOnly={ctx.viewAs} />
        ) : (
          <p className="text-sm text-slate-600">Room data is unavailable right now.</p>
        )}
      </SectionCard>
    </OperatorShell>
  );
}
