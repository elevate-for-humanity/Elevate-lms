import Link from 'next/link';
import { EPS_APPROVED_ARTWORK, TAX_PAYMENT_SETUP } from '@/lib/tax-software/refund-payment';
import { taxButton } from './TaxSiteShell';

/**
 * The EPS Financial offers section — advances, Refund Transfer and the
 * approved EPS materials — shared by the bank-products page and the tax
 * home page (/tax), where it advertises to hire-a-professional customers.
 * EPS products are for professional-preparation customers only; this
 * component is never rendered on the self-file/DIY surfaces.
 *
 * The reviewed EPS collateral requires provider approval before
 * publication, so the whole section stays behind TAX_PAYMENT_SETUP's
 * approvalVerified gate (flipped on Dec 23, 2026 after the genuine
 * EPS-approved artwork was received). The copy below is the reviewed
 * bank-products copy, unchanged — one source, so the two pages can
 * never drift apart.
 */
export function EpsOffers() {
  if (!TAX_PAYMENT_SETUP.approvalVerified) return null;
  return (
    <section
      aria-labelledby="eps-offers"
      className="mb-10 rounded-2xl border border-blue-200 bg-white p-6 sm:p-9"
    >
      <p className="text-sm font-bold uppercase tracking-wide text-[#073ca2]">
        Explore EPS Financial · 2027 tax season
      </p>
      <h2 id="eps-offers" className="mt-3 text-3xl font-black">
        More flexibility for your tax season.
      </h2>
      <p className="mt-4 max-w-3xl leading-7">
        Ask Supersonic Fast Cash about optional refund products through EPS, powered by Pathward®,
        N.A., Member FDIC. Office enrollment and software availability must be confirmed before an
        application can be offered.
      </p>
      <div className="mt-6 grid gap-5 md:grid-cols-2">
        <article className="rounded-xl border p-5">
          <h3 className="text-xl font-bold">Explore advances up to $7,500</h3>
          <p className="mt-3 leading-7">
            EPS lists $250 (where available), $500 and $1,000 loans at 0% APR; eligible larger
            advances from $1,250 to $7,500 carry 36% APR. Approval and amount depend on identity
            verification, underwriting, state and software availability.
          </p>
          <p className="mt-3 text-sm leading-6">
            The $7,500 maximum requires a well-qualified applicant with an expected refund of at
            least $10,592. An advance is a loan, not your tax refund. Loan principal and interest
            reduce refund proceeds. Other optional-product fees may apply.
          </p>
        </article>
        <article className="rounded-xl border p-5">
          <h3 className="text-xl font-bold">Ask about paying preparation fees from your refund</h3>
          <p className="mt-3 leading-7">
            An optional Refund Transfer can pay authorized fees from eligible refund proceeds. It
            is not a loan, requires e-filing and approval, and has fees. You can file without
            choosing a loan or Refund Transfer.
          </p>
          <p className="mt-3 text-sm leading-6">
            Ask which disbursement options are available: direct deposit, check or FasterMoney®
            Visa® Prepaid Card. Review the applicable fee schedule and agreement before deciding.
          </p>
        </article>
      </div>
      <p className="mt-5 text-sm leading-6">
        Published provider information reviewed November 2, 2026. Supersonic website bank
        processing is not active. No instant funding or approval is promised.
      </p>
      <div className="mt-5 flex flex-wrap gap-4">
        <Link href="/tax-software/contact" className={taxButton + ' bg-[#c8102e] text-white'}>
          Ask our team about EPS options →
        </Link>
        <a
          href="https://www.epstax.net/terms-conditions/"
          target="_blank"
          rel="noopener noreferrer"
          className={taxButton + ' border border-blue-200'}
        >
          Read current EPS terms
        </a>
      </div>
      <div className="mt-8 border-t border-blue-100 pt-6">
        <h3 className="text-xl font-bold">Approved EPS materials for our office</h3>
        <p className="mt-3 leading-7">
          These are EPS Financial&rsquo;s own approved print materials for the 2027 tax season,
          provided unmodified for display in our office. Download or print the piece you need.
        </p>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          The preview on each card is EPS&rsquo;s own PDF, shown exactly as supplied — including
          its product amounts and terms. Open the full PDF to read or print it.
        </p>
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          {EPS_APPROVED_ARTWORK.map((item) => (
            <figure
              key={item.file}
              className="overflow-hidden rounded-xl border border-blue-100 bg-white"
            >
              <iframe
                title={`${item.name} — EPS artwork preview`}
                src={`${item.href}#page=1&view=FitH`}
                loading="lazy"
                className="h-80 w-full bg-slate-50"
              />
              <figcaption className="border-t border-blue-100 p-4">
                <span className="font-bold text-[#073ca2]">{item.category}:</span>{' '}
                <a
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold underline"
                >
                  {item.name}
                </a>{' '}
                <span className="text-sm text-slate-600">Open full PDF</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
