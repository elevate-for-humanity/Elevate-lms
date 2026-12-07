import { GuidedW9Form } from '@/components/program-holder/GuidedW9Form';
import { ProgramHolderDocumentUpload } from '@/components/program-holder/ProgramHolderDocumentUpload';
import { ProgramHolderPaymentAddendum } from '@/components/program-holder/ProgramHolderPaymentAddendum';
import { PayoutAccessPanel } from '@/components/program-holder/PayoutAccessPanel';
import { ProgramHolderWorkspaceView } from '@/components/program-holder/ProgramHolderWorkspaceView';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import { getUploadedW9Status, type UploadedW9Status } from '@/lib/program-holder/document-review';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Payouts | Program Holder',
  robots: { index: false, follow: false },
};
export default async function Page() {
  // The W-9 form leads with the recorded state: a holder whose W-9 is
  // already approved (or pending review) sees that first instead of a
  // blank form implying nothing is on file.
  let w9Status: UploadedW9Status | undefined;
  try {
    const ctx = await requireProgramHolder({ allowPendingApproval: true });
    if (ctx.mode !== 'admin') {
      w9Status = await getUploadedW9Status(ctx.db, ctx.profile.id);
    }
  } catch {
    w9Status = undefined;
  }
  return (
    <>
      <ProgramHolderPaymentAddendum />
      <ProgramHolderWorkspaceView section="payouts" payoutPanel={<><GuidedW9Form existingStatus={w9Status} /><PayoutAccessPanel /><details open className="rounded-2xl border bg-white p-5"><summary className="min-h-11 cursor-pointer font-bold">Submit a training invoice</summary><ProgramHolderDocumentUpload invoiceOnly /></details></>} />
    </>
  );
}
