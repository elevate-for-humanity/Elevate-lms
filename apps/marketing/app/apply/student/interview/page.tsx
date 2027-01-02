import { EMT_INQUIRY_HREF, isEmtInquiryOnly } from '@/lib/programs/emt-inquiry-only';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { verifyPaidApplication } from '@/lib/enrollment/paid-application';
import Link from 'next/link';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { resolveSlug } from '@/lib/program-registry';
import {
  fallbackApplicationProgramOptions,
  loadApplicationProgramOptions,
} from '@/lib/programs/application-program-options';
import { getAdminClient } from '@/lib/supabase/admin';
import { getApprovedShops } from '@/lib/programs/host-shops';
import type { HostShopOption } from '@/lib/applications/host-shop-options';
import ParisApplicationWorkspace from './ParisApplicationWorkspace';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'PARIS Guided Application | Elevate for Humanity',
  description:
    'Complete your Elevate career-training application with PARIS by text or voice, in English or Spanish, while your progress is saved.',
  alternates: {
    canonical: 'https://www.elevateforhumanity.org/apply/student',
  },
};

async function loadApplicationPrograms() {
  try {
    const db = await getAdminClient();
    if (!db) throw new Error('Supabase admin client unavailable');
    // Canonical list (Dec 7, 2026): published DB programs with kind='program'
    // only — partner short courses (CPR, TB validation, skills labs) are
    // catalog offerings, not application programs. Same source and titles as
    // the public catalog and the standard form.
    // Bounded well under the default: this await gates the whole SSR
    // response (navigation commit + workspace mount), and the static
    // fallback below covers a slow/unreachable programs query.
    const options = await loadApplicationProgramOptions(db, { requireOpenEnrollment: true, timeoutMs: 2500 });
    if (options?.length) {
      return options.filter((program) => !isEmtInquiryOnly(program.slug));
    }
  } catch (error) {
    console.error(
      'paris.application.programs.load.failed',
      error instanceof Error ? error.message : String(error),
    );
  }

  // Recovery fallback only. Canonical application submission still resolves the
  // selected slug against public.programs before accepting the application.
  return fallbackApplicationProgramOptions().filter((program) => !isEmtInquiryOnly(program.slug));
}

async function loadApplicationHostShops(): Promise<HostShopOption[]> {
  try {
    // Referral picker source (Dec 18, 2026): the same canonical approved
    // host-shop records the host-shop directory uses — every cosmetology
    // salon, barber shop, and other approved host shop, with the area from
    // each shop's own record. Bounded like the programs load; on any
    // failure the picker simply offers the free-text / none fallbacks.
    const shops = await Promise.race([
      getApprovedShops(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
    if (!shops) return [];
    return shops
      .filter((shop) => shop.name?.trim())
      .map((shop) => ({ id: shop.id, name: shop.name, city: shop.city, state: shop.state }));
  } catch (error) {
    console.error(
      'paris.application.host-shops.load.failed',
      error instanceof Error ? error.message : String(error),
    );
    return [];
  }
}

export default async function ParisStudentApplicationPage({
  searchParams,
}: {
  searchParams: Promise<{
    program?: string;
    intent?: string;
    payment?: string;
    funding?: string;
    billing_invoice_id?: string; session_id?: string;
  }>;
}) {
  const params = await searchParams;
  const initialProgram = resolveSlug(params?.program || '') || '';
  if (isEmtInquiryOnly(params?.program) || isEmtInquiryOnly(initialProgram)) redirect(EMT_INQUIRY_HREF);
  const applicationIntent = params?.intent === 'enrollment' ? 'enrollment' : 'inquiry';
  const paymentSessionId = params?.billing_invoice_id || '';
  if (applicationIntent === 'enrollment' &&
      (!initialProgram || !await verifyPaidApplication(initialProgram, paymentSessionId))) {
    redirect(initialProgram ? `/enroll/${encodeURIComponent(initialProgram)}` : '/apply');
  }
  const paymentPreference = ['full', 'plan', 'bnpl'].includes(params?.payment || '')
    ? (params.payment as 'full' | 'plan' | 'bnpl')
    : undefined;
  const fundingPreference = ['self_pay', 'workone', 'wioa', 'grant', 'employer'].includes(
    params?.funding || '',
  )
    ? params.funding
    : undefined;
  if (applicationIntent === 'enrollment') {
    const query = new URLSearchParams({ program: initialProgram, intent: 'enrollment', billing_invoice_id: paymentSessionId });
    redirect(`/apply/student/form?${query}`);
  }
  const programs = await loadApplicationPrograms();
  const hostShops = await loadApplicationHostShops();

  return (
    <main className="min-h-screen bg-slate-50 text-slate-950">
      <div className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-3">
          <Breadcrumbs
            items={[
              { label: 'Apply', href: '/apply' },
              { label: 'Student Application', href: '/apply/student' },
              { label: 'PARIS Interview' },
            ]}
          />
        </div>
      </div>

      <section className="px-4 py-8 sm:py-10">
        <div className="mx-auto max-w-7xl">
          <div className="mb-6 flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
            <div className="max-w-3xl">
              <p className="text-xs font-black uppercase tracking-[0.18em] text-brand-red-700">
                Guided admissions workspace
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">
                Intake Application — talk with PARIS
              </h1>
              <p className="mt-3 text-sm leading-6 text-slate-700 sm:text-base">
                Choose PARIS for a guided conversation or use the standard application form. With
                PARIS, turn on “Hear PARIS” to hear each question, answer through the microphone, or
                type directly into the message box. Switch between English and Spanish without losing
                your place.
              </p>
              <p className="mt-2 text-sm leading-6 text-slate-700 sm:text-base" lang="es">
                Elija English o Español para comenzar — puede cambiar de idioma en cualquier momento
                sin perder su lugar. / Choose English or Español to begin — you can switch languages
                at any time without losing your place.
              </p>
            </div>
            <Link
              href={`/apply/student/form?${new URLSearchParams({
                ...(initialProgram ? { program: initialProgram } : {}),
                intent: applicationIntent,
                ...(paymentPreference ? { payment: paymentPreference } : {}),
                ...(fundingPreference ? { funding: fundingPreference } : {}),
                ...(paymentSessionId ? { billing_invoice_id: paymentSessionId } : {}),
              }).toString()}`}
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:border-slate-400 hover:bg-slate-50"
            >
              Use standard form instead
            </Link>
          </div>

          {applicationIntent === 'inquiry' && <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 p-5">
            <h2 className="text-xl font-bold">Two application stages</h2>
            <p className="mt-2"><strong>1. Intake Application:</strong> request information and discuss program options. No payment, enrollment, dashboard activation, or Host Shop placement is completed by intake.</p>
            <p className="mt-2"><strong>2. Full Enrollment Application:</strong> complete the full application and submit it — applying is free. Funded applicants are never asked for a deposit; self-pay students pay the required deposit or tuition to activate your enrollment and dashboard. Required onboarding and placement still apply before training starts.</p>
            {initialProgram && <Link href={`/enroll/${encodeURIComponent(initialProgram)}`} className="mt-4 inline-block rounded-xl bg-blue-700 px-5 py-3 font-bold text-white">Start Full Enrollment Application</Link>}
          </div>}
          <p className="mb-5 text-sm text-slate-700">
            Interested in EMT? <Link href={EMT_INQUIRY_HREF} className="font-bold text-blue-800 underline">Ask about future EMT training</Link> instead of starting an application.
          </p>
          <ParisApplicationWorkspace
            programs={programs}
            hostShops={hostShops}
            initialProgram={initialProgram}
            applicationIntent={applicationIntent}
            paymentSessionId={paymentSessionId}
            paymentPreference={paymentPreference}
            fundingPreference={fundingPreference}
          />

          <div className="mt-5 rounded-xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-600">
            PARIS assists with intake and completeness. Workforce agencies determine workforce-funding
            eligibility, authorized staff review admissions decisions and documents, and claimed
            apprenticeship transfer hours require supporting evidence and sponsor verification before
            credit is granted.
          </div>
        </div>
      </section>
    </main>
  );
}
