import type { Metadata } from 'next';
import Link from 'next/link';
import { TaxSiteShell, taxButton } from '../_components/TaxSiteShell';

const canonical = 'https://www.elevateforhumanity.org/tax-software/prepare-online';
const description = 'Prepare your own 2026 U.S. federal income tax return information online with Supersonic Fast Cash. Review your W-2, income and estimated federal taxes. IRS electronic submission is not yet available.';
export const metadata: Metadata = {
  title: { absolute: 'Prepare Your Own 2026 Taxes Online | Supersonic Fast Cash' },
  description,
  alternates: { canonical },
  openGraph: { title: 'Prepare Your Own Taxes Online | Supersonic Fast Cash', description, url: canonical },
};

const questions = [
  ['Can I prepare my own taxes online?', 'Yes. Start a secure Supersonic workspace, enter your 2026 U.S. federal tax information, review your documents and save your progress.'],
  ['Can I submit my tax return to the IRS now?', 'No. The current online workspace supports preparation and estimated federal calculations. Electronic filing is not yet available. Contact the professional tax service if you need filing assistance.'],
  ['How much does it cost?', 'Starting your tax information and base federal preparation is free. Additional forms or services may cost extra. Review the published pricing and your quote before committing.'],
  ['What documents should I gather?', 'Gather your W-2s, applicable 1099s, records of business income and expenses, and documents supporting deductions and credits. Review all information against the originals.'],
  ['Can I prepare state returns or request a refund advance?', 'The current self-service workspace does not offer state tax calculations or refund advance loans. Professional tax preparation and bank products are separate services.'],
] as const;

export default function PrepareOnlinePage() {
  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'Supersonic Fast Cash',
    url: canonical,
    applicationCategory: 'FinanceApplication',
    operatingSystem: 'Web',
    description,
    publisher: { '@type': 'Organization', name: 'Supersonic Fast Cash', url: 'https://www.elevateforhumanity.org/tax' },
  };
  return (
    <TaxSiteShell>
      <main>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }} />
        <section className="bg-[#082b66] px-6 py-14 !text-white sm:px-10 lg:px-14">
          <h1 className="max-w-3xl text-4xl font-black !text-white sm:text-5xl">Prepare your own taxes online</h1>
          <p className="mt-5 max-w-3xl text-lg leading-8 !text-white">Start your 2026 U.S. federal income tax preparation with guided questions, document review and estimated federal tax calculations. Save your progress in your private account.</p>
          <p className="mt-4 max-w-3xl leading-7 !text-white">Electronic submission to the IRS is not yet available. Preparing your information here does not file your return.</p>
          <div className="mt-8 flex flex-wrap gap-4">
            <Link href="/tax-software/self-file" className={taxButton + ' bg-white !text-[#082b66]'}>Start my tax preparation</Link>
            <Link href="/tax-software/pricing" className={taxButton + ' border border-white !text-white'}>See pricing</Link>
          </div>
        </section>
        <section className="px-6 py-12 sm:px-10 lg:px-14">
          <h2 className="text-3xl font-black">How online tax preparation works</h2>
          <ol className="mt-6 grid gap-6 md:grid-cols-3">
            <li className="rounded-xl border p-6"><h3 className="text-xl font-bold">Create your return</h3><p className="mt-3 leading-7">Sign in and select your filing status and tax year.</p></li>
            <li className="rounded-xl border p-6"><h3 className="text-xl font-bold">Enter and review income</h3><p className="mt-3 leading-7">Add your documents and verify the information before saving.</p></li>
            <li className="rounded-xl border p-6"><h3 className="text-xl font-bold">Review your estimate</h3><p className="mt-3 leading-7">Check your estimated federal taxes and review preparation charges.</p></li>
          </ol>
        </section>
        <section className="bg-slate-50 px-6 py-12 sm:px-10 lg:px-14">
          <h2 className="text-3xl font-black">Questions about preparing your own taxes</h2>
          <dl className="mt-6 max-w-4xl divide-y divide-slate-200">
            {questions.map(([q, a]) => <div key={q} className="py-5"><dt className="text-lg font-bold">{q}</dt><dd className="mt-2 leading-7">{a}</dd></div>)}
          </dl>
          <div className="mt-8 flex flex-wrap gap-4">
            <Link href="/tax-software/self-file" className={taxButton + ' bg-[#082b66] !text-white'}>Start preparing</Link>
            <Link href="/tax-software/contact" className={taxButton + ' border border-[#082b66] !text-[#082b66]'}>Get professional tax help</Link>
          </div>
        </section>
      </main>
    </TaxSiteShell>
  );
}
