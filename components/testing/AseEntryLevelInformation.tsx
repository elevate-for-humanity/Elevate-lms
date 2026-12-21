import Link from 'next/link';
import { ASE_ENTRY_LEVEL_INFORMATION } from '@/lib/testing/ase-entry-level';

export default function AseEntryLevelInformation({
  showProgramLink = true,
}: {
  showProgramLink?: boolean;
}) {
  const offering = ASE_ENTRY_LEVEL_INFORMATION;

  return (
    <section
      id={offering.id}
      aria-labelledby="ase-entry-level-heading"
      className="scroll-mt-24 border-y border-slate-200 bg-slate-50 px-4 py-12"
    >
      <div className="mx-auto max-w-6xl">
        <p className="text-xs font-black uppercase tracking-wider text-brand-red-700">
          Automotive and diesel assessments
        </p>
        <h2 id="ase-entry-level-heading" className="mt-2 text-3xl font-black text-slate-950">
          {offering.title}
        </h2>
        <p className="mt-4 max-w-3xl text-base leading-7 text-slate-700">
          {offering.availability}
        </p>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="font-bold text-slate-950">Entry-Level certification</h3>
            <p className="mt-2 text-sm leading-6 text-slate-700">{offering.credential}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="font-bold text-slate-950">Professional T-series exam preparation</h3>
            <p className="mt-2 text-sm leading-6 text-slate-700">
              {offering.professionalPreparation}
            </p>
          </div>
        </div>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Link
            href={offering.contactHref}
            className="inline-flex min-h-12 items-center justify-center rounded-xl bg-brand-red-700 px-6 py-3 font-bold text-white hover:bg-brand-red-800"
          >
            Ask about ASE Entry-Level testing
          </Link>
          {showProgramLink && (
            <Link
              href={offering.programHref}
              className="inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 bg-white px-6 py-3 font-bold text-slate-900 hover:bg-slate-100"
            >
              Explore diesel mechanic training
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
