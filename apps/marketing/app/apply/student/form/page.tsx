import { EMT_INQUIRY_HREF, isEmtInquiryOnly } from '@/lib/programs/emt-inquiry-only';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { verifyPaidApplication } from '@/lib/enrollment/paid-application';
import Link from 'next/link';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { getEnchantedHeartsProgram } from '@/lib/partners/enchanted-hearts';
import { workforceSourceOfferedFor } from '@/lib/programs/funding-options';
import { resolveSlug } from '@/lib/program-registry';
import StudentApplicationForm from '../StudentApplicationForm';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  applicationProgramOptionLabel,
  fallbackApplicationProgramOptions,
  loadApplicationProgramOptions,
} from '@/lib/programs/application-program-options';
import { hostShopStudentPrograms } from '@/lib/partners/host-shop-student-links';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Standard Student Application | Elevate for Humanity',
  description: 'Complete the standard Elevate student application form.',
  robots: { index: false, follow: true },
};

export default async function StandardStudentApplicationPage({
  searchParams,
}: {
  searchParams: Promise<{
    program?: string;
    host_shop?: string;
    intent?: string;
    payment?: string;
    billing_invoice_id?: string;
    session_id?: string;
    funding?: string;
  }>;
}) {
  const params = await searchParams;
  const initialProgram = resolveSlug(params?.program || '') || getEnchantedHeartsProgram(params?.program || '')?.slug || '';
  if (isEmtInquiryOnly(params?.program) || isEmtInquiryOnly(initialProgram)) redirect(EMT_INQUIRY_HREF);
  let hostShopName = '';
  if (params.host_shop) {
    const db = await requireAdminClient();
    const { data: shop, error } = await db
      .from('partners')
      .select('id,name,programs,program_type,partner_type')
      .eq('id', params.host_shop)
      .maybeSingle();
    if (error || !shop || !hostShopStudentPrograms(shop).includes(initialProgram)) {
      return (
        <main className="p-8">
          <h1>Host Shop program link unavailable</h1>
          <p>Please ask your Host Shop for a link to its assigned apprenticeship program.</p>
        </main>
      );
    }
    hostShopName = shop.name || '';
  }
  const applicationIntent = params?.intent === 'enrollment' ? 'enrollment' : 'inquiry';
  const paymentSessionId = params?.billing_invoice_id || '';
  // Owner rule (2026-11-28): a declared workforce-funding path is never
  // deposit-gated. Funded applicants skip the paid-session gate and submit
  // straight into Admissions review; /api/applications remains the
  // enforcement point (an unpaid self-pay enrollment still cannot submit,
  // and a funded application is never activated without verified funding).
  const rawFunding = String(params?.funding || '').trim().toLowerCase();
  const declaredFunding = rawFunding === 'workone' ? 'wioa' : rawFunding === 'employer' ? 'employer_sponsored' : rawFunding;
  const fundedPathDeclared = declaredFunding === 'employer_sponsored' ||
    (declaredFunding === 'agency_funding' && Boolean(getEnchantedHeartsProgram(initialProgram))) ||
    (['wioa', 'wrg', 'jri'].includes(declaredFunding) && workforceSourceOfferedFor(initialProgram, declaredFunding));
  if (
    applicationIntent === 'enrollment' &&
    !fundedPathDeclared &&
    (!initialProgram || !(await verifyPaidApplication(initialProgram, paymentSessionId)))
  ) {
    const checkoutQuery = new URLSearchParams({
      payment_plan: params?.payment === 'full' ? 'full' : 'installments',
    });
    redirect(
      initialProgram ? `/enroll/${encodeURIComponent(initialProgram)}?${checkoutQuery}` : '/apply',
    );
  }
  const isHvacApplication = initialProgram === 'hvac-technician';

  // Canonical program list (Dec 7, 2026): the same published DB programs the
  // catalog and PARIS use — replaces the form's former hard-coded 12.
  let programOptions: { value: string; label: string; price?: number }[] | undefined;
  try {
    const db = await requireAdminClient();
    const options = await loadApplicationProgramOptions(db);
    programOptions = (options ?? fallbackApplicationProgramOptions())
      .filter((program) => !isEmtInquiryOnly(program.slug))
      .map((program) => ({
        value: program.slug,
        label: applicationProgramOptionLabel(program, 'en'),
        ...(program.price ? { price: program.price } : {}),
      }));
  } catch {
    programOptions = undefined;
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950">
      <div className="mx-auto max-w-5xl">
        <Breadcrumbs
          items={[
            { label: 'Apply', href: '/apply' },
            { label: 'Student Application', href: '/apply/student' },
            { label: 'Standard Form' },
          ]}
        />
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
          <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
            <div>
              <p className="text-xs font-black uppercase tracking-widest text-brand-red-700">
                Standard form
              </p>
              <h1 className="mt-2 text-3xl font-black text-slate-950">
                {applicationIntent === 'enrollment'
                  ? 'Full Enrollment Application'
                  : 'Intake Application'}
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-700">
                {isHvacApplication
                  ? 'Apply for HVAC training here. Complete your information and submit directly to our admissions team.'
                  : 'This is the conventional form version. It submits through the same canonical application service used by the PARIS-guided interview.'}
              </p>
            </div>
            {!isHvacApplication && !hostShopName && !fundedPathDeclared && (
              <Link
                href={`/apply/student/interview?${new URLSearchParams({
                  ...(initialProgram ? { program: initialProgram } : {}),
                  intent: applicationIntent,
                  ...(paymentSessionId ? { billing_invoice_id: paymentSessionId } : {}),
                }).toString()}`}
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-red-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-brand-red-700"
              >
                Use PARIS instead
              </Link>
            )}
          </div>
          {applicationIntent === 'inquiry' && (
            <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 p-5">
              <h2 className="text-xl font-bold">Two application stages</h2>
              <p className="mt-2">
                <strong>1. Intake Application:</strong> request information and discuss program
                options. No payment, enrollment, dashboard activation, or Host Shop placement is
                completed by intake.
              </p>
              <p className="mt-2">
                <strong>2. Full Enrollment Application:</strong> complete the full application and
                submit it — applying is free. Funded applicants are never asked for a deposit;
                self-pay students pay the required deposit or tuition to activate enrollment and
                dashboard. Required onboarding and placement still apply before training starts.
              </p>
              {initialProgram && (
                <Link
                  href={`/enroll/${encodeURIComponent(initialProgram)}`}
                  className="mt-4 inline-block rounded-xl bg-blue-700 px-5 py-3 font-bold text-white"
                >
                  Start Full Enrollment Application
                </Link>
              )}
            </div>
          )}
          <StudentApplicationForm
            initialProgram={initialProgram}
            applicationIntent={applicationIntent}
            paymentSessionId={paymentSessionId}
            lockedProgram={Boolean(initialProgram)}
            initialHostShopName={hostShopName}
            initialFundingSource={fundedPathDeclared ? declaredFunding : ''}
            programOptions={programOptions}
          />
        </div>
      </div>
    </main>
  );
}
