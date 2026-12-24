import Link from 'next/link';
import { AdminPageShell } from '@/components/admin/AdminPageShell';
import { OPERATOR_MODULES, activeModules } from '@/lib/hub-operator/modules';
import type { OperatorContext } from '@/lib/hub-operator/access';

const HUB_SUBNAV = [
  { href: '/hub-operator/rooms', label: 'Rooms' },
  { href: '/hub-operator/services', label: 'Services' },
  { href: '/hub-operator/providers', label: 'Providers & availability' },
  { href: '/hub-operator/bookings', label: 'Bookings' },
];

function withViewAs(href: string, ctx: OperatorContext): string {
  if (!ctx.viewAs) return href;
  const separator = href.includes('?') ? '&' : '?';
  return `${href}${separator}viewAs=${ctx.operatorId}`;
}

export function OperatorShell({
  ctx,
  title,
  description,
  activeHref,
  children,
}: {
  ctx: OperatorContext;
  title: string;
  description?: string;
  activeHref?: string;
  children: React.ReactNode;
}) {
  const usable = activeModules(ctx.grantedKeys, ctx.ndaSigned);
  const usableKeys = new Set(usable.map((module) => module.key));
  const showHubSubnav = usableKeys.has('hub_operations') && HUB_SUBNAV.some((item) => item.href === activeHref);

  return (
    <AdminPageShell
      title={title}
      description={description}
      breadcrumbs={[
        { label: 'Admin', href: '/dashboard' },
        { label: 'Prestige Hub Dashboard', href: withViewAs('/hub-operator', ctx) },
        { label: title },
      ]}
    >
      <div className="space-y-5">
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-900">
                {ctx.viewAs ? `Viewing as ${ctx.operatorName}` : `${ctx.operatorName}’s dashboard`}
              </p>
              <p className="text-xs text-slate-500">
                {ctx.viewAs
                  ? 'Owner oversight view — this is exactly what the operator sees. Controls are hidden in this view.'
                  : 'Prestige Elevation Hub operator dashboard. Modules appear only when Elizabeth has granted them and the required NDA is signed.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs font-medium">
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">
                NDA {ctx.ndaSigned ? `signed ${new Date(ctx.nda!.signedAt).toLocaleDateString('en-US')}` : 'not signed'}
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">
                {ctx.grantedKeys.length} module{ctx.grantedKeys.length === 1 ? '' : 's'} granted
              </span>
              {ctx.isGrantAdmin && !ctx.viewAs ? (
                <Link href="/hub-operator/grants" className="rounded-full bg-slate-900 px-2.5 py-1 text-white">
                  Manage grants
                </Link>
              ) : null}
            </div>
          </div>
          <nav aria-label="Operator modules" className="mt-3 flex flex-wrap gap-1.5">
            <Link
              href={withViewAs('/hub-operator', ctx)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${activeHref === '/hub-operator' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
            >
              Dashboard
            </Link>
            {!ctx.ndaSigned ? (
              <Link
                href={withViewAs('/hub-operator/nda', ctx)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${activeHref === '/hub-operator/nda' ? 'bg-slate-900 text-white' : 'bg-amber-100 text-amber-900 hover:bg-amber-200'}`}
              >
                Required NDA
              </Link>
            ) : null}
            {usable.map((module) => (
              <Link
                key={module.key}
                href={withViewAs(module.href, ctx)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${activeHref === module.href ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
              >
                {module.label}
              </Link>
            ))}
          </nav>
          {showHubSubnav ? (
            <nav aria-label="Hub operations" className="mt-2 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2">
              {HUB_SUBNAV.map((item) => (
                <Link
                  key={item.href}
                  href={withViewAs(item.href, ctx)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${activeHref === item.href ? 'bg-teal-700 text-white' : 'bg-teal-50 text-teal-900 hover:bg-teal-100'}`}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          ) : null}
        </div>

        {!ctx.ndaSigned ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <span className="font-semibold">Required form outstanding.</span>{' '}
            {ctx.viewAs
              ? 'This operator has not signed the NDA yet, so no granted module is active in their dashboard.'
              : 'Your granted modules activate after you sign the Operator Confidentiality and Non-Disclosure Agreement.'}{' '}
            {!ctx.viewAs ? (
              <Link href="/hub-operator/nda" className="font-semibold underline">
                Read and sign the NDA
              </Link>
            ) : null}
          </div>
        ) : null}

        {children}

        <p className="px-1 text-xs leading-5 text-slate-500">
          Module set: {OPERATOR_MODULES.length} grantable modules, assigned by Elizabeth. Financial amounts other than
          the operator’s own earnings, credentials, platform internals, role administration and Elizabeth’s personal
          information are not part of this dashboard.
        </p>
      </div>
    </AdminPageShell>
  );
}

export function OperatorDenied({ message }: { message: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-5 py-10 text-center">
      <p className="font-semibold text-slate-900">This module is not active for this dashboard.</p>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-slate-600">{message}</p>
      <Link href="/hub-operator" className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
        Back to the dashboard
      </Link>
    </div>
  );
}
