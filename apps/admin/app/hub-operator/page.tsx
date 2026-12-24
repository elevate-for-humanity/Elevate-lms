import { redirect } from 'next/navigation';
import Link from 'next/link';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell } from '@/components/hub-operator/OperatorShell';
import { SectionCard, EmptyState } from '@/components/hub-operator/OperatorUi';
import { OPERATOR_MODULES } from '@/lib/hub-operator/modules';
import { loadHubAdminData } from '@/lib/hub-operator/operations';
import { loadHubBookingAlerts } from '@/lib/hub-operator/notifications';

export const dynamic = 'force-dynamic';

export default async function HubOperatorHomePage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  const showTotals = contextHasActiveModule(ctx, 'hub_totals');
  const showAlerts = contextHasActiveModule(ctx, 'hub_operations');
  const [hubData, alerts] = await Promise.all([
    showTotals || showAlerts ? loadHubAdminData(ctx.db).catch(() => null) : Promise.resolve(null),
    showAlerts ? loadHubBookingAlerts(ctx.db).catch(() => []) : Promise.resolve([]),
  ]);

  const now = Date.now();
  const bookings = hubData?.bookings ?? [];
  const totals = hubData
    ? [
        { label: 'Rooms configured', value: hubData.rooms.length },
        { label: 'Active rooms', value: hubData.rooms.filter((room) => room.isActive).length },
        { label: 'Services configured', value: hubData.services.length },
        { label: 'Providers configured', value: hubData.providers.length },
        { label: 'Upcoming bookings', value: bookings.filter((booking) => new Date(booking.startAt).getTime() >= now && booking.status !== 'cancelled').length },
        { label: 'Confirmed bookings', value: bookings.filter((booking) => booking.status === 'confirmed').length },
        { label: 'Awaiting payment', value: bookings.filter((booking) => booking.status === 'pending_payment').length },
        { label: 'Cancelled bookings', value: bookings.filter((booking) => booking.status === 'cancelled').length },
      ]
    : [];

  const granted = new Set(ctx.grantedKeys);
  const viewSuffix = ctx.viewAs ? `?viewAs=${ctx.operatorId}` : '';

  return (
    <OperatorShell
      ctx={ctx}
      title="Prestige Hub Dashboard"
      description="The operator's backend home for the Prestige Elevation Hub: hub operations, his website, and the operations modules Elizabeth has granted."
      activeHref="/hub-operator"
    >
      <div className="space-y-5">
        {alerts.length ? (
          <SectionCard title="Latest booking notifications">
            <ul className="space-y-2">
              {alerts.map((alert) => (
                <li key={alert.id} className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-950">
                  <span className="font-medium">{alert.message}</span>{' '}
                  <span className="text-xs text-teal-800">
                    {new Date(alert.createdAt).toLocaleString('en-US', { timeZone: 'America/New_York' })}
                  </span>
                </li>
              ))}
            </ul>
          </SectionCard>
        ) : null}

        {showTotals ? (
          <SectionCard title="Hub totals — counts only">
            {hubData ? (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {totals.map((total) => (
                  <div key={total.label} className="rounded-lg bg-slate-50 px-3 py-3">
                    <p className="text-2xl font-bold text-slate-900">{total.value}</p>
                    <p className="mt-0.5 text-xs font-medium text-slate-500">{total.label}</p>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState>Hub totals are unavailable right now.</EmptyState>
            )}
            <p className="mt-3 text-xs leading-5 text-slate-500">
              Operational counts for the hub only. No money totals are part of this dashboard.
            </p>
          </SectionCard>
        ) : null}

        <SectionCard title="Modules">
          {ctx.visible.length ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {OPERATOR_MODULES.filter((module) => granted.has(module.key)).map((module) => {
                const active = ctx.ndaSigned;
                return (
                  <div key={module.key} className="flex flex-col rounded-lg border border-slate-200 p-4">
                    <p className="text-sm font-bold text-slate-900">{module.label}</p>
                    <p className="mt-1 flex-1 text-xs leading-5 text-slate-500">{module.description}</p>
                    {active ? (
                      <Link
                        href={`${module.href}${viewSuffix}`}
                        className="mt-3 inline-block rounded-lg bg-slate-900 px-3 py-1.5 text-center text-xs font-semibold text-white"
                      >
                        Open
                      </Link>
                    ) : (
                      <p className="mt-3 rounded-lg bg-amber-50 px-3 py-1.5 text-center text-xs font-semibold text-amber-900">
                        Activates after the NDA is signed
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState>
              No modules are granted to this dashboard yet. Elizabeth assigns module grants from her admin; when a
              grant is added it appears here, and it activates once the required NDA is signed.
            </EmptyState>
          )}
        </SectionCard>

        {ctx.isGrantAdmin && !ctx.viewAs ? (
          <SectionCard title="Owner tools">
            <div className="flex flex-wrap gap-2">
              <Link href="/hub-operator/grants" className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
                Manage operator grants
              </Link>
              <Link
                href={`/hub-operator?viewAs=${ctx.operatorId}`}
                className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-800"
              >
                Preview this dashboard
              </Link>
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-500">
              To see an operator&apos;s dashboard exactly as they see it, open it with their user id as the view-as
              target — for the hub operator, use the Manage grants screen, which resolves him by his profile email.
            </p>
          </SectionCard>
        ) : null}
      </div>
    </OperatorShell>
  );
}
