import { redirect } from 'next/navigation';
import { resolveOperatorContext } from '@/lib/hub-operator/access';
import { OperatorShell } from '@/components/hub-operator/OperatorShell';
import { SectionCard } from '@/components/hub-operator/OperatorUi';
import { NdaForm } from '@/components/hub-operator/NdaForm';
import { OPERATOR_NDA_TEXT, OPERATOR_NDA_VERSION } from '@/lib/hub-operator/nda-text';

export const dynamic = 'force-dynamic';

export default async function HubOperatorNdaPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  return (
    <OperatorShell
      ctx={ctx}
      title="Operator NDA"
      description="The Operator Confidentiality and Non-Disclosure Agreement — a required form. Granted modules activate only after it is signed."
      activeHref="/hub-operator/nda"
    >
      {ctx.ndaSigned && ctx.nda ? (
        <SectionCard title="Signed and on file">
          <div className="space-y-2 text-sm leading-6 text-slate-700">
            <p>
              Signed by <span className="font-semibold text-slate-900">{ctx.nda.signerName}</span> on{' '}
              {new Date(ctx.nda.signedAt).toLocaleString('en-US', { timeZone: 'America/New_York' })} (agreement
              version {ctx.nda.agreementVersion}).
            </p>
            <p>
              The signed copy is filed on the operator&apos;s record and is visible to Elizabeth in her admin. All
              granted modules are active.
            </p>
          </div>
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-semibold text-slate-800">Read the signed agreement text</summary>
            <pre className="mt-3 max-h-[420px] overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 p-4 font-sans text-sm leading-6 text-slate-700">
              {OPERATOR_NDA_TEXT}
            </pre>
          </details>
        </SectionCard>
      ) : ctx.viewAs ? (
        <SectionCard title="Not signed yet">
          <p className="text-sm leading-6 text-slate-700">
            This operator has not signed the NDA (version {OPERATOR_NDA_VERSION}) yet, so none of their granted
            modules are active. Signing happens in the operator&apos;s own session — this oversight view cannot sign
            for them.
          </p>
        </SectionCard>
      ) : (
        <NdaForm documentText={OPERATOR_NDA_TEXT} />
      )}
    </OperatorShell>
  );
}
