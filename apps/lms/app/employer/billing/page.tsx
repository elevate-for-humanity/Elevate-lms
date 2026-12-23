import { Metadata } from 'next';
import Link from 'next/link';
import { requireRole } from '@/lib/auth/require-role';
import { createClient } from '@/lib/supabase/server';
import { canPreviewEmployer } from '@/lib/admin/employer-preview-authority';
import { resolveEmployerPortalReader } from '@/lib/employer/portal-reader';
import {
  PARTNER_INVOICE_STATUS_LABELS,
  listPartnerInvoices,
  type PartnerInvoice,
} from '@/lib/billing/partner-invoices';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import PartnerInvoiceForm from './PartnerInvoiceForm';
import { sendEmployerInvoice, voidEmployerInvoice } from './actions';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Billing & Invoices',
  description: 'Create and track invoices to Elevate for Humanity',
};

function money(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function InvoiceRow({ invoice, readOnly }: { invoice: PartnerInvoice; readOnly: boolean }) {
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-bold text-slate-900">{invoice.invoiceNumber || 'Draft invoice'}</p>
          <p className="text-sm text-slate-600">
            {new Date(invoice.createdAt).toLocaleDateString('en-US')}
            {invoice.dueAt ? ` · Due ${invoice.dueAt}` : ''}
            {invoice.paidAt ? ` · Paid ${new Date(invoice.paidAt).toLocaleDateString('en-US')}` : ''}
          </p>
        </div>
        <div className="text-right">
          <p className="font-bold text-slate-900">{money(invoice.totalCents)}</p>
          <p className="text-sm font-semibold text-slate-700">
            {PARTNER_INVOICE_STATUS_LABELS[invoice.status]}
          </p>
        </div>
      </div>
      <ul className="mt-2 space-y-1 text-sm text-slate-700">
        {invoice.lineItems.map((item, index) => (
          <li key={index} className="flex flex-wrap justify-between gap-2">
            <span>
              {item.description}
              {item.quantity !== 1 ? ` × ${item.quantity}` : ''}
            </span>
            <span>{money(item.quantity * item.unitAmountCents)}</span>
          </li>
        ))}
      </ul>
      {invoice.notes ? <p className="mt-2 text-sm text-slate-600">{invoice.notes}</p> : null}
      {invoice.status === 'paid' && invoice.paymentProvider ? (
        <p className="mt-2 text-sm text-slate-600">
          Paid through {invoice.paymentProvider === 'quickbooks' ? 'QuickBooks' : 'PayPal'}
          {invoice.paymentReference ? ` · Reference ${invoice.paymentReference}` : ''}
        </p>
      ) : null}
      {!readOnly && (invoice.status === 'draft' || invoice.status === 'sent') ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {invoice.status === 'draft' ? (
            <form action={sendEmployerInvoice}>
              <input type="hidden" name="invoice_id" value={invoice.id} />
              <button
                type="submit"
                className="min-h-11 rounded-lg bg-brand-blue-600 px-4 py-2 font-semibold text-white hover:bg-brand-blue-700"
              >
                Send to Elevate
              </button>
            </form>
          ) : null}
          <form action={voidEmployerInvoice}>
            <input type="hidden" name="invoice_id" value={invoice.id} />
            <button
              type="submit"
              className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700"
            >
              Void invoice
            </button>
          </form>
        </div>
      ) : null}
    </li>
  );
}

export default async function EmployerBillingPage({
  searchParams,
}: {
  searchParams: Promise<{ created?: string }>;
}) {
  const { user, effectiveRoles } = await requireRole(['employer', 'sponsor', 'admin', 'staff']);
  const session = await createClient();
  const isAdmin = canPreviewEmployer(effectiveRoles);
  const { reader, employer, previewing } = await resolveEmployerPortalReader(session, user.id, isAdmin);
  const params = await searchParams;

  if (!employer) {
    return (
      <main className="p-6">
        <h1 className="text-2xl font-bold">Employer profile required</h1>
        <p className="mt-2 text-slate-700">Complete employer setup before invoicing.</p>
        <Link href="/employer/setup" className="text-brand-blue-700 hover:underline">
          Open employer setup
        </Link>
      </main>
    );
  }

  const invoices = await listPartnerInvoices(reader, 'employer', employer.id);
  const readOnly = previewing;

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="mx-auto max-w-7xl px-4 py-4">
        <Breadcrumbs items={[{ label: 'Employer', href: '/employer' }, { label: 'Billing & Invoices' }]} />
      </div>
      <h1 className="mb-2 text-3xl font-bold">Billing &amp; Invoices</h1>
      <p className="mb-6 max-w-3xl text-slate-700">
        Invoice Elevate for Humanity for the services your agreement covers. Amounts are yours to
        enter — nothing is pre-filled or charged by the platform. Elevate pays sent invoices through
        QuickBooks or PayPal, and the payment shows here once it is recorded.
      </p>

      {params.created ? (
        <p role="status" className="mb-6 rounded-lg border border-slate-300 bg-white p-4 font-semibold text-slate-800">
          Draft invoice saved. Send it to Elevate when it is ready.
        </p>
      ) : null}

      {!employer.approved ? (
        <div className="rounded-lg border bg-white p-6 shadow-sm">
          <h2 className="text-lg font-bold">Approval required</h2>
          <p className="mt-2 text-slate-700">
            Invoicing opens once your employer account is approved and your agreement is in place.
          </p>
        </div>
      ) : (
        <>
          {!readOnly ? (
            <div className="mb-6 rounded-lg border bg-white p-6 shadow-sm">
              <h2 className="mb-4 text-lg font-bold">Create an invoice</h2>
              <PartnerInvoiceForm />
            </div>
          ) : null}
          <div className="rounded-lg border bg-white p-6 shadow-sm">
            <h2 className="mb-2 text-lg font-bold">Your invoices</h2>
            {invoices.length === 0 ? (
              <p className="text-slate-600">No invoices yet. Your invoices will be listed here.</p>
            ) : (
              <ul className="divide-y">
                {invoices.map((invoice) => (
                  <InvoiceRow key={invoice.id} invoice={invoice} readOnly={readOnly} />
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
