import { redirect } from 'next/navigation';
import Link from 'next/link';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard } from '@/components/hub-operator/OperatorUi';

export const dynamic = 'force-dynamic';

export default async function HubOperatorMailPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!contextHasActiveModule(ctx, 'mail_calendar')) {
    return (
      <OperatorShell ctx={ctx} title="Mail & calendar" activeHref="/hub-operator/mail">
        <OperatorDenied message="The mail & calendar module is not active for this dashboard. It appears here once Elizabeth grants it and the operator NDA is signed." />
      </OperatorShell>
    );
  }

  return (
    <OperatorShell
      ctx={ctx}
      title="Mail & calendar"
      description="Entry points to your own interoffice mail and your calendar. These open your own mailbox and schedule — never Elizabeth's personal mail or calendar."
      activeHref="/hub-operator/mail"
    >
      <div className="grid gap-5 md:grid-cols-2">
        <SectionCard title="Interoffice mail">
          <p className="text-sm leading-6 text-slate-700">
            Your Elevate interoffice mailbox — messages sent to you inside the platform, including booking and lead
            notifications copied there.
          </p>
          <Link href="/mail" className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
            Open my mail
          </Link>
        </SectionCard>
        <SectionCard title="Calendar">
          <p className="text-sm leading-6 text-slate-700">
            Your calendar in the Admin — your appointments and the hub schedule you run day to day. Providers&apos;
            bookable hours live in their own availability windows under Hub operations.
          </p>
          <Link href="/calendar" className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
            Open my calendar
          </Link>
        </SectionCard>
      </div>
    </OperatorShell>
  );
}
