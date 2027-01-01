import Link from 'next/link';
import { taxButton } from './TaxSiteShell';

/**
 * The free-preparation offers, consolidated into one statement
 * (Elizabeth's direction, Jan 1, 2027): everything that is free is
 * shown together in a single line — first W-2 filers, seniors,
 * students and people with disabilities — instead of four separate
 * blocks. The eligibility-confirmation note stays: qualifying simple
 * returns, confirmed before work begins.
 */
export function FreePreparationOffers({ contact = false }: { contact?: boolean }) {
  return (
    <section id="free-preparation" aria-labelledby="free-preparation-heading" className="scroll-mt-6 bg-[#f0f5ff] px-6 py-12 sm:px-10 lg:px-14">
      <h2 id="free-preparation-heading" className="text-3xl font-black text-[#082b66] sm:text-4xl">Free tax preparation offers</h2>
      <p className="mt-3 max-w-2xl leading-7 text-slate-700">Start with Supersonic Fast Cash. See if your simple return qualifies for free preparation.</p>
      <article className="mt-7 rounded-xl border border-blue-200 bg-white p-5 sm:p-6">
        <p className="text-3xl font-black uppercase tracking-wide text-[#082b66]">Free</p>
        <p className="mt-2 text-lg leading-8 text-slate-800">
          Free preparation for qualifying simple returns — <strong>all free</strong> for first W-2
          filers, seniors, students and people with disabilities.
        </p>
      </article>
      <p className="mt-5 max-w-3xl text-sm leading-6 text-slate-700">
        These offers cover qualifying simple return preparation. We confirm eligibility and return scope before work begins; additional forms, state preparation or optional services may have separate disclosed charges. Preparation is not IRS submission.
      </p>
      <Link href={contact ? '#request-help' : '/tax-software/contact#free-preparation'} className={taxButton + ' mt-5 bg-[#c8102e] !text-white'}>
        Request free tax preparation →
      </Link>
    </section>
  );
}
