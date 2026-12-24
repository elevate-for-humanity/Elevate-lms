import { redirect } from 'next/navigation';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard } from '@/components/hub-operator/OperatorUi';
import { BookingsManager } from '@/components/hub-operator/HubManagers';
import { loadHubAdminData } from '@/lib/hub-operator/operations';
import { loadHubBookingAlerts } from '@/lib/hub-operator/notifications';

export const dynamic = 'force-dynamic';

export default async function HubOperatorBookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!contextHasActiveModule(ctx, 'hub_operations')) {
    return (
      <OperatorShell ctx={ctx} title="Bookings" activeHref="/hub-operator/bookings">
        <OperatorDenied message="Hub operations is not active for this dashboard. It appears here once Elizabeth grants it and the operator NDA is signed." />
      </OperatorShell>
    );
  }

  const [data, alerts] = await Promise.all([
    loadHubAdminData(ctx.db).catch(() => null),
    loadHubBookingAlerts(ctx.db).catch(() => []),
  ]);

  return (
    <OperatorShell
      ctx={ctx}
      title="Bookings"
      description="Every hub booking — rooms and service appointments — with booker, time, status and paid-status. New and confirmed bookings also raise a notification on this dashboard."
      activeHref="/hub-operator/bookings"
    >
      <div className="space-y-5">
        {alerts.length ? (
          <SectionCard title="Booking notifications">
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
        <SectionCard title="All bookings">
          {data ? (
            <BookingsManager bookings={data.bookings} readOnly={ctx.viewAs} />
          ) : (
            <p className="text-sm text-slate-600">Booking data is unavailable right now.</p>
          )}
        </SectionCard>
      </div>
    </OperatorShell>
  );
}
