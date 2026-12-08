import Link from 'next/link';

/**
 * LMS 404 (Dec 7, 2026, X1): course and lesson URLs that cannot resolve
 * previously rendered a bare framework 404 with no portal chrome. This
 * page renders inside the LMS segment with navigation back to the
 * learner dashboard and portal home, so a bad or stale link never
 * strands a student on a blank page.
 */
export default function LmsNotFound() {
  return (
    <main className="min-h-screen bg-slate-50 text-slate-950">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <p className="text-base font-extrabold">Elevate Learner Portal</p>
          <nav className="flex flex-wrap gap-4 text-sm font-bold text-slate-700">
            <Link href="/lms/dashboard" className="underline">
              My dashboard
            </Link>
            <Link href="/lms" className="underline">
              Portal home
            </Link>
          </nav>
        </div>
      </header>
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <h1 className="text-3xl font-extrabold">We could not find that page</h1>
        <p className="mt-3 max-w-2xl text-base font-medium text-slate-700">
          The course or lesson link may be out of date, or the course is not part of your
          enrollment. Head back to your dashboard to pick up where you left off — your progress
          is saved there.
        </p>
        <Link
          href="/lms/dashboard"
          className="mt-6 inline-flex rounded-lg bg-slate-900 px-5 py-3 text-sm font-bold text-white"
        >
          Go to my dashboard
        </Link>
      </section>
    </main>
  );
}
