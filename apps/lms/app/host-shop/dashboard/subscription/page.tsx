import HostShopFinanceForm from '@/components/host-shop/HostShopFinanceForm';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { requireRole } from '@/lib/auth/require-role';
import { HOST_SHOP_ROLES } from '@/lib/rbac/role-matrix';
import { getHostShopBoard } from '@/lib/partner/board';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Partnership & Finance | Host Shop Portal',
  description:
    'Host-shop partnership is free at Elevate for Humanity. There are no host-shop fees, plans, or subscription tiers.',
  robots: { index: false, follow: false },
};

/**
 * Owner ruling (reaffirmed Dec 28, 2026): host shops are FREE — no fees, no
 * tiers, no subscription, ever. The host-shop charging apparatus was
 * eradicated in production on Dec 28, 2026. This page therefore presents no
 * subscription record, plan, price, or renewal: there is nothing for a host
 * shop to subscribe to. What remains is the finance-request form (an invoice
 * or funding question a shop sends TO Elevate), which the documents page
 * links to at #finance-requests.
 */
export default async function HostShopPartnershipPage() {
  const { user } = await requireRole(HOST_SHOP_ROLES);
  const board = await getHostShopBoard(user.id);

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.14em] text-brand-blue-700">{board.partner?.name || 'Host Shop'}</p>
          <h1 className="mt-2 text-3xl font-black text-slate-950">Partnership &amp; Finance Requests</h1>
          <p className="mt-2 text-slate-600">
            Host-shop partnership at Elevate for Humanity is free. There are no host-shop fees, plans, or subscription tiers.
          </p>
        </div>
        <Link href="/host-shop/dashboard" className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50">Back to dashboard</Link>
      </div>

      <section className="mt-6 rounded-3xl border border-brand-green-200 bg-brand-green-50 p-7 sm:p-9">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-brand-green-700" />
          <div>
            <h2 className="text-xl font-black text-brand-green-950">No subscription, no billing — partnership is free</h2>
            <p className="mt-2 max-w-2xl leading-7 text-brand-green-950">
              Elevate does not charge host shops to participate, list, or host apprentices, and there is no
              subscription record to manage here. If a page, email, or invoice ever asks your shop to pay a
              host-shop fee or tier, do not pay it — contact Elevate so it can be corrected.
            </p>
          </div>
        </div>
      </section>

      <div id="finance-requests"><HostShopFinanceForm /></div>
    </main>
  );
}
