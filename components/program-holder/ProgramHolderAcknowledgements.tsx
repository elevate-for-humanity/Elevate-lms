'use client';
import { useState } from 'react';
import { ENCHANTED_HEARTS, formatUsd } from '@/lib/partners/enchanted-hearts';

export function ProgramHolderAcknowledgements({
  requiresEnchantedHeartsTerms = false,
  requiresSeparateNda = false,
  cnaRevisionId,
  recordedTypes = [],
}: {
  requiresEnchantedHeartsTerms?: boolean;
  requiresSeparateNda?: boolean;
  cnaRevisionId?: string | null;
  recordedTypes?: string[];
}) {
  // The workspace already loads this holder's recorded acknowledgements from
  // program_holder_acknowledgements — the same table Compliance and admin
  // read. Render recorded items as completed instead of presenting them as
  // outstanding work; only unrecorded items stay actionable.
  const rightsRecorded = recordedTypes.includes('rights');
  const ndaRecorded = ['nda', 'non_disclosure', 'confidentiality'].some((type) =>
    recordedTypes.includes(type),
  );
  const nonCompeteRecorded = recordedTypes.includes('non_compete');
  const enchantedRecorded = recordedTypes.includes('enchanted_hearts_referral_terms');
  const allRecorded =
    !cnaRevisionId &&
    rightsRecorded &&
    (requiresSeparateNda || (ndaRecorded && nonCompeteRecorded)) &&
    (!requiresEnchantedHeartsTerms || enchantedRecorded);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(formData: FormData) {
    setBusy(true);
    setMessage('');
    try {
    const response = await fetch('/api/program-holder/acknowledgements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rights: formData.get('rights') === 'yes',
        nda: formData.get('nda') === 'yes',
        non_compete: formData.get('non_compete') === 'yes',
        ...(cnaRevisionId ? {
          cnaRevisionId,
          typedSignature: formData.get('typedSignature'),
          electronicConsent: formData.get('electronicConsent') === 'yes',
        } : {}),
        enchanted_hearts_referral_terms: formData.get('enchanted_hearts_referral_terms') === 'yes',
      }),
    });
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Your session or connection changed. Reload the page and try again.');
    const result = await response.json().catch(() => ({}));
    setMessage(
      response.ok
        ? 'Acknowledgements recorded.'
        : result.error || 'Unable to save acknowledgements.',
    );
    if (response.ok) window.setTimeout(() => window.location.reload(), 500);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The request could not be completed. Please retry.');
    } finally {
      setBusy(false);
    }
  }
  if (requiresSeparateNda && !cnaRevisionId) {
    return (
      <a href="/program-holder/agreements" className="inline-flex min-h-11 items-center font-bold text-blue-700 underline">
        Open your CNA digital signing checklist
      </a>
    );
  }
  if (allRecorded) {
    return (
      <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm">
        <h2 className="text-lg font-black">Required onboarding acknowledgements</h2>
        <p className="mt-1 text-sm text-slate-700">
          All required acknowledgements are on file. Nothing further is outstanding here.
        </p>
        <ul className="mt-3 space-y-2 text-sm font-semibold">
          <li>Rights and responsibilities — Recorded</li>
          {!requiresSeparateNda && <li>Confidentiality and student privacy — Recorded</li>}
          {!requiresSeparateNda && <li>Non-compete and non-solicitation — Recorded</li>}
          {requiresEnchantedHeartsTerms && <li>Enchanted Hearts referral terms — Recorded</li>}
        </ul>
      </section>
    );
  }
  return (
    <form action={submit} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-black">Required onboarding acknowledgements</h2>
      <p className="mt-1 text-sm text-slate-600">
        Sign the handbook separately, then review the remaining acknowledgements below.
      </p>
      <div className="mt-3 flex flex-wrap gap-3 text-sm font-bold text-blue-700">
        <a href="/program-holder/handbook">
          Read and sign the Program Holder Handbook
        </a>
        <a href="/program-holder/rights-responsibilities">
          Read Rights and Responsibilities
        </a>
        {!requiresSeparateNda && (
          <a href="/program-holder/non-compete">Read Non-Compete Terms</a>
        )}
        {!requiresSeparateNda && (
          <a href="/program-holder/agreements">
            Review your assigned Program Holder agreement
          </a>
        )}
      </div>
      <div className="mt-4 space-y-3">
        <label className="flex items-start gap-3 rounded-xl border p-4 text-sm font-semibold">
          <input name="rights" value="yes" type="checkbox" required={!rightsRecorded} defaultChecked={rightsRecorded} disabled={rightsRecorded} className="mt-1" /> I reviewed
          and accept the rights and responsibilities.
          {rightsRecorded && (
            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-black text-emerald-800">Recorded</span>
          )}
        </label>
        {!requiresSeparateNda && (
          <label className="flex items-start gap-3 rounded-xl border p-4 text-sm font-semibold">
            <input name="nda" value="yes" type="checkbox" required={!ndaRecorded} defaultChecked={ndaRecorded} disabled={ndaRecorded} className="mt-1" />
            I reviewed and accept the confidentiality and student privacy obligations in the full Program Holder agreement linked above.
            {ndaRecorded && (
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-black text-emerald-800">Recorded</span>
            )}
          </label>
        )}
        {!requiresSeparateNda && (
          <label className="flex items-start gap-3 rounded-xl border p-4 text-sm font-semibold">
            <input name="non_compete" value="yes" type="checkbox" required={!nonCompeteRecorded} defaultChecked={nonCompeteRecorded} disabled={nonCompeteRecorded} className="mt-1" /> I
            reviewed and agree to the Program Holder non-compete and non-solicitation terms.
            {nonCompeteRecorded && (
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-black text-emerald-800">Recorded</span>
            )}
          </label>
        )}
        {requiresEnchantedHeartsTerms && enchantedRecorded ? (
          <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold">
            Enchanted Hearts referral, pricing, and payment terms — Recorded
          </p>
        ) : requiresEnchantedHeartsTerms ? (
          <div className="rounded-xl border-2 border-fuchsia-200 bg-fuchsia-50 p-4 text-sm text-slate-800">
            <h3 className="font-black text-slate-950">
              Enchanted Hearts referral, pricing, and payment terms
            </h3>
            <ul className="mt-3 list-disc space-y-2 pl-5 leading-6">
              <li>All Elevate-referred students must be contacted and served through Elevate.</li>
              <li>
                Do not solicit, divert, enroll, invoice, or accept payment from an Elevate-referred
                student outside Elevate's authorized workflow.
              </li>
              <li>
                Student contact details may be used only for authorized follow-up in this portal;
                they may not be exported, reused, or shared.
              </li>
              <li>
                Elevate collects the student-facing price. The provider receives the listed share,
                and Elevate retains the difference for administration and coordination. The margin
                varies by offering and is not a flat markup.
              </li>
              <li>
                Provider payments require cleared student funds, approved onboarding documents, a
                verified payout destination, completed service milestones, and adjustment for
                refunds or chargebacks.
              </li>
            </ul>
            <div className="mt-4 overflow-x-auto rounded-lg border border-fuchsia-200 bg-white">
              <table className="min-w-full text-left text-xs">
                <thead className="bg-fuchsia-100 text-slate-950">
                  <tr>
                    <th className="p-2">Program</th>
                    <th className="p-2">Provider share</th>
                    <th className="p-2">Elevate price</th>
                  </tr>
                </thead>
                <tbody>
                  {ENCHANTED_HEARTS.programs.map((program) => (
                    <tr key={program.slug} className="border-t border-fuchsia-100">
                      <td className="p-2 font-semibold">{program.title}</td>
                      <td className="p-2">{formatUsd(program.providerShareCents)}</td>
                      <td className="p-2 font-black">{formatUsd(program.retailPriceCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <label className="mt-4 flex items-start gap-3 rounded-lg border border-fuchsia-300 bg-white p-3 font-semibold">
              <input
                name="enchanted_hearts_referral_terms"
                value="yes"
                type="checkbox"
                required
                className="mt-1"
              />
              I accept the Enchanted Hearts referral, student-contact, pricing, checkout, and
              provider-payment terms above.
            </label>
          </div>
        ) : null}
      </div>
      {cnaRevisionId && (
        <div className="mt-4 space-y-3">
          <label className="block text-sm font-semibold">
            Type your full name as your electronic signature
            <input name="typedSignature" type="text" autoComplete="name" minLength={2} maxLength={160}
              required className="mt-1 block w-full max-w-md rounded-lg border px-3 py-2" />
          </label>
          <label className="flex items-start gap-3 rounded-xl border p-4 text-sm font-semibold">
            <input name="electronicConsent" value="yes" type="checkbox" required className="mt-1" />
            I consent to use my typed name to sign the selected acknowledgements electronically.
          </label>
        </div>
      )}
      <button
        disabled={busy}
        className="mt-4 rounded-lg bg-slate-950 px-5 py-3 text-sm font-black text-white disabled:opacity-50"
      >
        {busy ? 'Saving…' : cnaRevisionId ? 'Sign acknowledgements online' : 'Record acknowledgements'}
      </button>
      {message && (
        <p role="status" className="mt-3 text-sm font-bold">
          {message}
        </p>
      )}
    </form>
  );
}
