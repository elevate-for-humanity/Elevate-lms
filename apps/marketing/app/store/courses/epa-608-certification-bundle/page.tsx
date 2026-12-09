import Link from 'next/link';
import { getCatalogProduct } from '@/lib/store/db';
import { ESCO_EPA608_BUNDLE } from '@/lib/store/esco-epa608-bundle';
import { loadProgramForPage } from '@/lib/programs/load-program-page';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'EPA 608 Certification Bundle — Course + Proctored ESCO Exam | Elevate Store',
  description:
    'The self-pay EPA 608 bundle: the full HVAC / EPA 608 course, four practice exams, and the official ESCO EPA 608 exam proctored in-house by Elevate for Humanity.',
};

export default async function EscoEpa608BundlePage() {
  const [loaded, catalogProduct] = await Promise.all([
    loadProgramForPage(ESCO_EPA608_BUNDLE.programSlug),
    getCatalogProduct(ESCO_EPA608_BUNDLE.slug),
  ]);
  const priceLabel = loaded?.program.selfPayCost ?? 'Contact admissions';
  // Store-cart purchase is offered only when a matching active catalog
  // product exists at the program's published self-pay tuition. Otherwise
  // the purchase route is the standard self-pay enrollment flow — the page
  // never presents a checkout that is not really wired.
  const tuitionCents = (() => {
    const parsed = Number(String(loaded?.program.selfPayCost ?? '').replace(/[^0-9.]/g, ''));
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) : null;
  })();
  const cartAvailable =
    catalogProduct?.isActive === true &&
    tuitionCents !== null &&
    catalogProduct.price === tuitionCents;

  return (
    <main className="min-h-screen bg-white px-4 py-8 text-stone-950 sm:py-12">
      <div className="mx-auto max-w-6xl">
        <Link href="/store" className="inline-flex min-h-11 items-center font-bold underline">
          Back to Elevate Store
        </Link>
        <section className="mt-6">
          <p className="font-bold uppercase tracking-wider text-red-700">
            Elevate for Humanity · Self-pay certification bundle
          </p>
          <h1 className="mt-3 max-w-3xl text-3xl font-black leading-tight sm:text-5xl">
            EPA 608 Certification Bundle
            <br />
            <span className="text-red-700">Course + Practice Exams + Proctored ESCO Exam</span>
          </h1>
          <p className="mt-5 max-w-3xl text-lg leading-relaxed">
            Train and test in one place. Elevate is a national ESCO test provider, so your EPA
            Section 608 exam is proctored by Elevate in-house — finish the course, pass the
            practice exams, and sit the real exam with the same team that trained you.
          </p>
          <p className="mt-5 text-4xl font-black">
            {priceLabel} <span className="text-base font-normal">one-time · self-pay · one learner</span>
          </p>
          <p className="mt-3 max-w-3xl leading-relaxed">
            The bundle price is the HVAC program&apos;s published self-pay tuition. Payment is
            processed through QuickBooks or PayPal during enrollment.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            {cartAvailable ? (
              <Link
                href={`/store/cart?add=${ESCO_EPA608_BUNDLE.slug}`}
                className="inline-flex min-h-12 items-center rounded-lg bg-red-700 px-6 py-3 font-bold text-white"
              >
                Buy the bundle · {priceLabel}
              </Link>
            ) : (
              <Link
                href={ESCO_EPA608_BUNDLE.enrollHref}
                className="inline-flex min-h-12 items-center rounded-lg bg-red-700 px-6 py-3 font-bold text-white"
              >
                Enroll self-pay · {priceLabel}
              </Link>
            )}
            <Link
              href="/programs/hvac-technician"
              className="inline-flex min-h-12 items-center px-2 font-bold underline"
            >
              See the full program
            </Link>
          </div>
          <p className="mt-4 max-w-3xl rounded-xl border border-stone-300 p-4 text-sm leading-relaxed">
            <strong>Enrolling through WorkOne, WIOA, the Workforce Ready Grant, or another
            agency?</strong> Do not buy this bundle. Funded students are never charged for
            training or testing — your EPA 608 exam is arranged through your funding path.
            Apply through the funded track on the program page instead.
          </p>
        </section>

        <section className="mt-10 border-t border-stone-200 pt-8" aria-label="What is included">
          <h2 className="text-2xl font-bold">What the bundle includes</h2>
          <div className="mt-5 grid gap-5 md:grid-cols-3">
            {ESCO_EPA608_BUNDLE.includes.map((item) => (
              <article key={item.title} className="rounded-xl border border-stone-300 p-5">
                <h3 className="text-lg font-bold">{item.title}</h3>
                <p className="mt-3 leading-relaxed">{item.text}</p>
              </article>
            ))}
          </div>
          <p className="mt-6 max-w-3xl text-sm leading-relaxed text-stone-600">
            Exam scheduling happens after enrollment: your proctor session is booked once you
            have completed the course and its practice exams. One learner per bundle; the exam
            attempt included is the ESCO EPA Section 608 exam administered at Elevate.
          </p>
        </section>
      </div>
    </main>
  );
}
