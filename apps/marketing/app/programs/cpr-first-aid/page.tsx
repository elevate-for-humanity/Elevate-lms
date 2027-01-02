import { loadProgramForPage } from "@/lib/programs/load-program-page";
import ProgramDetailPage from "@/components/programs/ProgramDetailPage";
import heroBanners from "@/content/heroBanners";
import { notFound } from "next/navigation";
import Link from "next/link";

export const revalidate = 3600;

export default async function CprFirstAidPage() {
  const loaded = await loadProgramForPage("cpr-first-aid");
  if (!loaded) return notFound();
  const p = loaded.program;
  const banner = heroBanners["cpr-first-aid"] ?? null;
  return (
    <>
      <ProgramDetailPage program={p} banner={banner} />
      <section className="border-t border-slate-200 bg-white px-4 py-10">
        <div className="mx-auto max-w-6xl">
          <h2 className="text-2xl font-black tracking-tight text-slate-950">
            Pay over time for CPR &amp; First Aid
          </h2>
          <p className="mt-3 max-w-3xl text-base leading-7 text-slate-700">
            Buy Now, Pay Later lets an approved financing provider split tuition into smaller
            scheduled payments instead of one full payment. Approval, payment dates, and final
            terms depend on the option you choose.
          </p>
          <div className="mt-6">
            <Link
              href="/programs/cpr-first-aid/payment/bnpl"
              className="inline-flex min-h-12 items-center justify-center rounded-xl border-2 border-brand-blue-700 bg-white px-7 py-3.5 font-black text-brand-blue-900 hover:bg-sky-50"
            >
              See Monthly Payment Options
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}

export async function generateMetadata() {
  const loaded = await loadProgramForPage("cpr-first-aid");
  if (!loaded) return { title: "CPR & First Aid" };
  const p = loaded.program;
  return {
    title: p.metaTitle ?? p.title ?? "CPR & First Aid",
    description: p.metaDescription ?? p.subtitle ?? "",
    alternates: { canonical: "https://www.elevateforhumanity.org/programs/cpr-first-aid" },
  };
}
