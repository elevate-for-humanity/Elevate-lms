import Link from 'next/link';
import { verifyPaidApplication } from '@/lib/enrollment/paid-application';

export async function VerifiedPaymentReceipt({ program, invoiceId, label }: {
  program: string; invoiceId?: string; label: string;
}) {
  // A legacy session token or the most recent unrelated payment cannot substantiate this receipt.
  const evidence = invoiceId && /^[a-f0-9-]{36}$/i.test(invoiceId)
    ? await verifyPaidApplication(program, invoiceId).catch(() => null) : null;
  const cents = Number(evidence?.invoice.total_cents);
  const verified = evidence && Number.isSafeInteger(cents) && cents > 0;
  const query = new URLSearchParams({program, intent: 'enrollment', billing_invoice_id: invoiceId ?? ''});
  return (
    <main className="min-h-screen bg-slate-50 px-5 py-16">
      <section className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="mb-3 text-2xl font-bold">{verified ? 'Payment confirmed' : 'Payment verification pending'}</h1>
        <p className="mb-4">{label}</p>
        {verified ? <>
          <p className="text-lg">Amount paid {new Intl.NumberFormat('en-US', {style:'currency', currency:'USD'}).format(cents / 100)}</p>
          <p className="my-4">Your account shows the current status of your enrollment.</p>
          <Link className="block font-semibold text-blue-800 underline" href={evidence.enrollment.status === 'active' ?
            'https://app.elevateforhumanity.org/learner/dashboard' : '/apply/student/form?' + query.toString()}>
            {evidence.enrollment.status === 'active' ? 'Open my dashboard' : 'Continue my application'}
          </Link>
        </> : <>
          <p>We could not confirm a payment for this enrollment. Check your invoice while signed in before making another payment.</p>
          <Link className="mt-4 block text-blue-800 underline" href="https://app.elevateforhumanity.org/billing">Check invoices</Link>
        </>}
        <Link className="mt-4 block text-blue-800 underline" href="/contact">Contact support</Link>
      </section>
    </main>
  );
}
