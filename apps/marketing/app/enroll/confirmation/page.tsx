import { VerifiedPaymentReceipt } from '@/components/enrollment/VerifiedPaymentReceipt';

export const dynamic = 'force-dynamic';

export default async function Confirmation({ searchParams }: {
  searchParams: Promise<{billing_invoice_id?: string}>;
}) {
  const query = await searchParams;
  const program = {slug:'barber-apprenticeship', title:'Barber Apprenticeship'};
  return <VerifiedPaymentReceipt program={program.slug} label={program.title} invoiceId={query.billing_invoice_id} />;
}
