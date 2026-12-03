import Link from 'next/link';
import { DocumentSignatureBlock } from '@/components/documents';
import { ACHIEVE_HOLDER_ID, achieveCnaAgreements, achieveCnaRevisionId, achieveDocumentVersion, hasCurrentAchieveSignature } from '@/lib/program-holder/achieve-cna-agreements';
import FullProgramHostAgreement from '@/components/program-holder/FullProgramHostAgreement';
import { PrintDocumentControl } from '@/components/program-holder/PrintDocumentControl';
import { ProgramHolderAcknowledgements } from '@/components/program-holder/ProgramHolderAcknowledgements';
import { ProgramHolderPaymentAddendum } from '@/components/program-holder/ProgramHolderPaymentAddendum';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Full onboarding forms | Elevate', robots: { index: false, follow: false } };

export default async function FullOnboardingFormsPage() {
  const context = await requireProgramHolder({ allowPendingApproval: true });
  if (context.mode === 'admin') return <p>Select a partner from the admin dashboard to review their documents.</p>;
  const { data: holder, error } = await context.db.from('program_holders').select('organization_name,features,approved_at,status').eq('id', context.holderId).single();
  if (error) throw new Error('Assigned agreement could not load.');
  if (context.holderId !== ACHIEVE_HOLDER_ID) return <main className="mx-auto max-w-5xl space-y-5 p-5"><Link className="text-blue-800 underline" href="/program-holder/documents">Back to forms</Link><h1 className="text-3xl font-black">{holder.organization_name}: assigned agreements</h1><PrintDocumentControl /><ProgramHolderPaymentAddendum full />
    {Array.isArray(holder.features?.custom_mou?.requirements) && <section className="rounded-2xl border p-5"><h2 className="text-xl font-bold">Your role-specific requirements</h2><ul className="list-disc pl-5 space-y-2">{holder.features.custom_mou.requirements.filter((item: unknown) => typeof item === 'string').map((item: string)=><li key={item}>{item}</li>)}</ul></section>}
    <Link className="inline-flex min-h-12 items-center font-bold text-blue-800 underline" href="/program-holder/sign-mou">Review your personalized MOU, recorded original and signature status</Link>
    <Link className="inline-flex min-h-12 items-center font-bold text-blue-800 underline" href="/program-holder/non-compete">Read your confidentiality, non-compete and non-solicitation obligations</Link>
    <p className="text-sm">The full master terms below support your assigned MOU. Your executed individual agreement and addenda control any specific exceptions; this page does not recreate an absent original.</p><FullProgramHostAgreement /></main>;
  const packet = achieveCnaAgreements(holder.features);
  const revisionId = achieveCnaRevisionId(holder.features);
  const mouSigned = hasCurrentAchieveSignature(holder.features, 'mou', packet?.digest);
  const ndaSigned = hasCurrentAchieveSignature(holder.features, 'nda', packet?.digest);
  const approved = holder.approved_at && ['active', 'approved', 'approved_pending_mou'].includes(holder.status);
  const hasPublishedPacket = Boolean(packet?.signingArtifactComplete && revisionId && approved);
  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-8 text-slate-950 print:max-w-none">
      <div className="print:hidden">
        <Link href="/program-holder/dashboard" className="font-bold text-blue-700 underline">Back to dashboard</Link>
        <h1 className="mt-4 text-3xl font-bold">Sign your CNA agreements online</h1>
        <p className="mt-3 leading-7">Sign here in your portal. Opening or replying to the email does not sign either document. No printing, scanning, or uploads are needed.</p>
        {hasPublishedPacket && !ndaSigned && context.mode === 'holder' && (
          <a href="#sign-cna-nda" className="mt-3 inline-flex min-h-11 items-center font-bold text-blue-800 underline">
            Jump to NDA signature steps
          </a>
        )}
        {context.mode === 'preview' && (
          <p className="mt-3 font-semibold">Administrator preview is read only. The Program Holder signs from their own account.</p>
        )}
      </div>
      <section className="space-y-3 rounded-xl border bg-white p-5">
        <h2 className="text-xl font-bold">1. Program Holder MOU and Schedule A</h2>
        {hasPublishedPacket ? (
          <>
            <p>Review the agreement, including the payment schedule and incorporated terms.</p>
            <Link className="inline-flex min-h-11 items-center font-bold text-blue-700 underline" href="/program-holder/sign-mou">
              {mouSigned ? 'View your signed MOU' : 'Open the MOU for digital signature'}
            </Link>
          </>
        ) : <p>Waiting for Elevate to publish the finalized agreement. You do not need to upload anything again.</p>}
      </section>
      <section className="space-y-3 rounded-xl border bg-white p-5">
        <h2 className="text-xl font-bold">2. CNA confidentiality agreement</h2>
        {hasPublishedPacket && packet ? <p className="whitespace-pre-wrap">{packet.nda}</p> : (
          <p>Signing opens when Elevate publishes the finalized confidentiality agreement.</p>
        )}
        {ndaSigned && <p className="font-semibold">Your signature for this NDA is recorded.</p>}
        {hasPublishedPacket && packet && revisionId && !ndaSigned && context.mode === 'holder' && (
          <div id="sign-cna-nda" className="scroll-mt-24 space-y-3">
            <div aria-labelledby="cna-nda-signing-steps" className="rounded-xl border border-blue-200 bg-blue-50 p-4">
              <h3 id="cna-nda-signing-steps" className="font-bold">How to sign the CNA NDA</h3>
              <ol className="mt-2 list-decimal space-y-1 pl-5">
                <li>Review the agreement, then enter your full legal name in the form below.</li>
                <li>Select <strong>Type signature</strong> and type your name again in the signature field.</li>
                <li>Check the box to consent to signing electronically.</li>
                <li>Select <strong>Sign the CNA NDA</strong>. The button stays gray until the required fields and consent are complete.</li>
              </ol>
            </div>
            <DocumentSignatureBlock agreementType="nda" agreementVersion={achieveDocumentVersion('nda', packet.digest, revisionId)}
              requireTypedOrDrawn buttonLabel="Sign the CNA NDA" nextUrl="/program-holder/agreements" />
          </div>
        )}
      </section>
      {hasPublishedPacket && context.mode === 'holder' && (
        <section className="space-y-2">
          <h2 className="text-xl font-bold">3. Record onboarding acknowledgements online</h2>
          <ProgramHolderAcknowledgements requiresSeparateNda cnaRevisionId={revisionId} />
        </section>
      )}
    </main>
  );
}
