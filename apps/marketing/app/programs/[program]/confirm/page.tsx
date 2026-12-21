import { VerifiedPaymentReceipt } from '@/components/enrollment/VerifiedPaymentReceipt';
import { getBeautyProgram } from '@/lib/programs/beauty-programs';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function Confirmation({ searchParams, params }: {
  searchParams: Promise<{billing_invoice_id?: string}>;
  params: Promise<{program:string}>;
}) {
  const query = await searchParams;
  const program = getBeautyProgram((await params).program);
  if (!program) notFound();
  return <VerifiedPaymentReceipt program={program.slug} label={program.title} invoiceId={query.billing_invoice_id} />;
}
