import { ReceiptText } from 'lucide-react';
import { requireRole } from '@/lib/auth/require-role';
import { HOST_SHOP_ROLES } from '@/lib/rbac/role-matrix';
import HostShopInvoicesClient from '@/components/host-shop/HostShopInvoicesClient';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Billing & Invoices | Host Shop Portal',
  description: 'Create and track invoices to Elevate for Humanity.',
  robots: { index: false, follow: false },
};

export default async function HostShopBillingPage() {
  await requireRole(HOST_SHOP_ROLES);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="mb-6">
        <div className="flex items-center gap-2 text-brand-blue-700">
          <ReceiptText className="h-5 w-5" />
          <p className="text-sm font-extrabold uppercase tracking-[0.12em]">Host Shop Billing</p>
        </div>
        <h1 className="mt-2 text-3xl font-black text-slate-950">Billing &amp; Invoices</h1>
        <p className="mt-2 text-slate-600">
          Create invoices to Elevate for Humanity and track them from draft to paid — separate from
          the one-off finance request form on the Subscription page.
        </p>
      </div>
      <HostShopInvoicesClient />
    </div>
  );
}
