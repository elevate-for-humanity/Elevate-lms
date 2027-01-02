'use client';

import { useState, useEffect, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useParams, useRouter } from 'next/navigation';
import { EMT_INQUIRY_HREF, isEmtInquiryOnly } from '@/lib/programs/emt-inquiry-only';
import { BookOpen, Key, CheckCircle, AlertCircle, ArrowRight, Tag } from 'lucide-react';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { logger } from '@/lib/logger';
import { getInitialProgramInvoiceCents } from '@/lib/programs/deposit-policy';
import ProgramDepositCalculator from '@/components/programs/ProgramDepositCalculator';
import { downPaymentCents, programInstallmentTerms, publicInstallmentInput } from '@/lib/programs/installment-terms';
import { getEnchantedHeartsProgram, ENCHANTED_HEARTS } from '@/lib/partners/enchanted-hearts';
import { enrollmentFundingSource, workforceFundingOfferedFor } from '@/lib/programs/funding-options';
import { ACCOUNT_EMAIL_REQUIRED_ERROR, isPayerEmail } from '@/lib/billing/payer-identity';
import { paymentSetupTarget } from '@/lib/enrollment/payment-setup-target';
import { siteUrls } from '@/lib/utils/site-urls';
import { PaidEnrollmentHandoff, readVerifiedPaymentHandoff, type VerifiedPaymentHandoff } from '@/components/programs/PaidEnrollmentHandoff';
import AutopayRequirementNotice from '@/components/apply/AutopayRequirementNotice';

function getClientSearchParam(name: string) {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get(name);
}

interface Program {
  id: string;
  name: string;
  slug?: string;
  description: string;
  duration_weeks: number | null;
  requires_license: boolean;
  is_free: boolean;
  price: number | null;
  total_cost: number | null;
  funding_eligible: boolean;
  category?: string;
}

export default function EnrollPage() {
  const params = useParams();
  const router = useRouter();
  const programId = params.programId as string;
  const onlineSchoolProgram = ['healthcare-training', 'enchanted-hearts'].includes(getClientSearchParam('partner') || '') &&
    Boolean(getEnchantedHeartsProgram(programId) || ENCHANTED_HEARTS.programs.some((item) => item.programId === programId));

  const [program, setProgram] = useState<Program | null>(null);
  const [licenseKey, setLicenseKey] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [enrolling, setEnrolling] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'quickbooks' | 'affirm'>(() =>
    getClientSearchParam('payment_method') === 'affirm' ? 'affirm' : 'quickbooks',
  );
  const [message, setMessage] = useState('');
  const [paymentUrl, setPaymentUrl] = useState('');
  const [verifiedPayment, setVerifiedPayment] = useState<VerifiedPaymentHandoff | null>(null);
  const paymentCheckSequence = useRef(0);
  const [apprenticeshipDisclosureAccepted, setApprenticeshipDisclosureAccepted] = useState(false);
  const [downPaymentSelection, setDownPaymentSelection] = useState<{ routeId: string; value: string } | null>(() => {
    const value = getClientSearchParam('down_payment');
    return value === null ? null : { routeId: programId, value };
  });
  const programSlug = program?.slug || programId;
  const tuitionCents = Math.round(Number(program?.price ?? program?.total_cost ?? 0) * 100);
  const downPayment = publicInstallmentInput(programSlug, tuitionCents,
    downPaymentSelection?.routeId === programId ? { slug: programSlug, value: downPaymentSelection.value } : null);
  const setDownPayment = (value: string) => setDownPaymentSelection({ routeId: programId, value });
  const [couponCode, setCouponCode] = useState(
    () => getClientSearchParam('coupon')?.toUpperCase() || '',
  );
  // Account identity is hydrated from the verified session, never URL data.
  const [payerName, setPayerName] = useState('');
  const [payerEmail, setPayerEmail] = useState('');
  const [applicationRef] = useState(() => getClientSearchParam('ref') || '');
  const [paymentPlan, setPaymentPlan] = useState<'full' | 'installments'>(() =>
    getClientSearchParam('payment_plan') === 'full' ? 'full' : 'installments',
  );
  // Owner rule (2026-11-28): a deposit may be asked ONLY of self-paying
  // applicants. The funding branch is chosen before any payment UI renders.
  const [fundingPath, setFundingPath] = useState<'undecided' | 'funded' | 'employer' | 'self_pay'>(() => {
    // Partner mode (Phase 3.2 flag 1): the funding fieldset is hidden for
    // partner programs, so the path must resolve from the partner context
    // itself — partner CNA tuition is agency/partner-funded, never a
    // deposit path. Without this the page dead-ended at 'undecided'.
    if (onlineSchoolProgram) return 'funded';
    const declared = getClientSearchParam('funding');
    if (declared === 'wioa' || declared === 'wrg' || declared === 'workone' || declared === 'jri') return 'funded';
    if (declared === 'employer' || declared === 'employer_sponsored') return 'employer';
    if (declared === 'self_pay') return 'self_pay';
    return 'undecided';
  });
  const [eligibility, setEligibility] = useState<any>(null);
  const supabase = createClient();

  useEffect(() => {
    setApprenticeshipDisclosureAccepted(false);
    // Bind URL choices to this enrollment route. Untouched inputs follow the
    // loaded program's canonical tuition, including a deposit capped at tuition.
    const queryDownPayment = getClientSearchParam('down_payment');
    setDownPaymentSelection(current => current?.routeId === programId
      ? current
      : queryDownPayment === null ? null : { routeId: programId, value: queryDownPayment });
    if (isEmtInquiryOnly(programId)) {
      window.location.replace(EMT_INQUIRY_HREF);
      return;
    }
    loadProgram();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programId]);

  useEffect(() => {
    // Rehydrate the invoice identity from the signed-in account, not a URL.
    const prefillPayerIdentity = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      const { data: profile } = await supabase
        .from('profiles')
        .select('email, full_name')
        .eq('id', user.id)
        .maybeSingle();
      setPayerName((current) => current || profile?.full_name || '');
      setPayerEmail(user.email || '');
    };
    void prefillPayerIdentity();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadProgram = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const response = await fetch(`/api/enroll/program/${encodeURIComponent(programId)}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      const result = await response.json();
      if (!response.ok || !result.program)
        throw new Error(result.error || 'Unable to load program.');
      const data = result.program;
      if (isEmtInquiryOnly(data.slug)) {
        window.location.replace(EMT_INQUIRY_HREF);
        return;
      }

      setProgram(data);
      // Workforce funding may be offered only for programs in the verified
      // registry (lib/programs/funding-options). A ?funding=wioa deep link
      // must not route an applicant for a self-pay-only program (e.g. the
      // beauty apprenticeships) into the funded application.
      if (!onlineSchoolProgram && !workforceFundingOfferedFor(data.slug)) {
        setFundingPath((current) => (current === 'funded' ? 'undecided' : current));
      }
      if (!/apprentice/i.test(data.slug || '') && !getClientSearchParam('payment_plan')) setPaymentPlan('full');

      // Public program details must not wait for a separate authenticated RPC.
      // Checkout retains its server-side eligibility and payment enforcement.
      void checkEligibility(data.id);
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'An unexpected error occurred';
      logger.error('Enrollment program load failed:', errorMessage);
      setLoadError('Program details could not be loaded. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const verifyPayment = async (signal?: AbortSignal) => {
    if (!program?.slug || onlineSchoolProgram) return;
    const slug = program.slug;
    const check = ++paymentCheckSequence.current;
    try {
      const response = await fetch(`/api/programs/enroll/payment-status?program=${encodeURIComponent(slug)}`, { cache: 'no-store', signal });
      const result = await response.json();
      if (signal?.aborted || check !== paymentCheckSequence.current) return;
      if (!response.ok) {
        if (response.status !== 401) setMessage(result.error || 'Unable to verify payment.');
        // A temporary read failure is not a reason to reopen payment checkout
        // for an already confirmed invoice. Recheck access before offering it.
        setVerifiedPayment(current => current?.programSlug === slug
          ? response.status === 401 ? null : {...current, dashboardReady: false}
          : current);
        return;
      }
      const handoff = readVerifiedPaymentHandoff(slug, result);
      // Partner-school payment still follows its established registration path.
      if (handoff && result.school_registration === true) {
        window.location.assign(handoff.applicationUrl);
        return;
      }
      setVerifiedPayment(handoff);
    } catch {
      if (!signal?.aborted && check === paymentCheckSequence.current) {
        setMessage('Unable to verify payment. Please try again.');
        setVerifiedPayment(current => current?.programSlug === slug ? {...current, dashboardReady: false} : current);
      }
    }
  };

  useEffect(() => {
    if (!program?.slug || onlineSchoolProgram) return;
    const controller = new AbortController();
    void verifyPayment(controller.signal);
    const timer = window.setInterval(() => { void verifyPayment(controller.signal); }, 15000);
    const onReturn = () => { void verifyPayment(controller.signal); };
    window.addEventListener('pageshow', onReturn);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener('pageshow', onReturn); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [program?.slug, onlineSchoolProgram]);

  const checkEligibility = async (resolvedProgramId?: string) => {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const { data, error } = await supabase.rpc('can_user_enroll', {
        p_user_id: user.id,
        p_program_id: resolvedProgramId ?? program?.id ?? programId,
        p_license_key: licenseKey || null,
      });

      if (error) throw error;
      setEligibility(data);
    } catch (error) {
      /* Error handled silently */
      logger.error('Eligibility check error:', error);
    }
  };

  const goFundedApplication = () => {
    const slug = program?.slug || programId;
    const source = enrollmentFundingSource(slug, onlineSchoolProgram ? 'partner' : fundingPath, getClientSearchParam('funding'));
    if (!source) {
      setMessage('Workforce funding is not offered for this program. Choose employer sponsorship or self-pay to continue.');
      return;
    }
    if (/apprentice/i.test(program?.slug || '') && !apprenticeshipDisclosureAccepted) {
      setMessage('Please review and acknowledge the apprenticeship training, licensing, materials and payment disclosures before continuing.');
      return;
    }
    router.push(`/apply/student/form?${new URLSearchParams({ program: slug, intent: 'enrollment', funding: source })}`);
  };

  const handleEnroll = async () => {
    // Phase 3.2 flag 3: this guard applies to EVERY priced program. It used
    // to exempt funding-eligible programs, which let an undecided priced
    // enrollment fall through to a silent 'wioa' checkout default below —
    // no application collected, and the funded result was presented with
    // payment copy.
    if (!program?.is_free && (program?.price || program?.total_cost) && fundingPath === 'undecided') {
      setMessage(workforceFundingOfferedFor(program?.slug)
        ? 'Choose how you will fund this program first: workforce funding, employer sponsorship, or self-pay.'
        : 'Choose how you will fund this program first: employer sponsorship or self-pay.');
      return;
    }
    if (/apprentice/i.test(program?.slug || '') && !apprenticeshipDisclosureAccepted) {
      setMessage('Please review and acknowledge the apprenticeship training, licensing, materials and payment disclosures before continuing.');
      return;
    }
    setEnrolling(true);
    setMessage('');

    // Preserve only non-identity checkout choices across the canonical LMS
    // login. Names and emails are rehydrated after authentication.
    const signInToContinue = () => {
      setMessage('Please sign in or create your free account to finish paying.');
      const query = new URLSearchParams(window.location.search);
      query.set('payment_plan', paymentPlan);
      query.set('payment_method', paymentMethod);
      query.set('down_payment', downPayment);
      if (fundingPath === 'self_pay' || fundingPath === 'employer') query.set('funding', fundingPath);
      if (couponCode.trim()) query.set('coupon', couponCode.trim());
      else query.delete('coupon');
      if (applicationRef) query.set('ref', applicationRef);
      const destination = new URL(paymentSetupTarget(programId, query), siteUrls.site).toString();
      router.push(`/login?redirect=${encodeURIComponent(destination)}`);
    };

    try {
      if (program?.requires_license && !licenseKey) {
        setMessage('This program requires a license key');
        setEnrolling(false);
        return;
      }

      // Programs are free if: is_free=true OR funding_eligible (WIOA/WRG covers cost)
      const isFreeProgram = program?.is_free === true;
      const isPaid = !isFreeProgram && (program?.price || program?.total_cost);
      // Only an explicit self-pay choice takes the payment checkout.
      // Funded/employer choices are routed to the funded application
      // below (no invoice, no deposit), and an undecided priced program —
      // funding-eligible or not — was already stopped by the guard above
      // (Phase 3.2 flag 3: no silent 'wioa' default).
      const useSelfPayCheckout = Boolean(isPaid && fundingPath === 'self_pay');

      if (useSelfPayCheckout) {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError || !user) {
          signInToContinue();
          return;
        }
        if (!isPayerEmail(user.email)) {
          setMessage(ACCOUNT_EMAIL_REQUIRED_ERROR);
          setEnrolling(false);
          return;
        }
        const customDownPayment = !onlineSchoolProgram && paymentMethod === 'quickbooks' && paymentPlan === 'installments' && /apprentice/i.test(program?.slug || '')
          ? downPaymentCents(downPayment) : undefined;
        if (customDownPayment !== undefined) programInstallmentTerms(program!.slug!, Math.round(Number(program!.price ?? program!.total_cost) * 100), customDownPayment);
        // Use canonical program enrollment checkout
        const response = await fetch('/api/programs/enroll/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            program_id: program?.id || programId,
            funding_source: 'self_pay',
            payment_method: paymentMethod,
            payment_plan: onlineSchoolProgram || paymentMethod === 'affirm' ? 'full' : paymentPlan,
            down_payment_cents: customDownPayment,
            coupon_code: onlineSchoolProgram ? undefined : couponCode.trim() || undefined,
            partner_key: getClientSearchParam('partner') || undefined,
            require_full_application: !onlineSchoolProgram,
            payer_name: payerName.trim(),
            payer_email: user.email,
            application_ref: applicationRef || undefined,
          }),
        });

        const data = await response.json();

        if (response.status === 401 && data.code === 'account_required') {
          signInToContinue();
          return;
        }

        if (!response.ok) {
          throw new Error(data.error || 'Failed to start checkout');
        }

        if (data.url) {
          setPaymentUrl(data.url);
          setMessage('Opening secure checkout. After payment, return here to verify dashboard access and complete your enrollment application.');
          window.location.assign(data.url);
          return;
        }
      } else if (fundingPath === 'funded' || fundingPath === 'employer') {
        // Funded and employer-sponsored applicants never enter a payment
        // checkout (Phase 3.2 flags 1 + 3): they complete the full
        // application, which Admissions reviews while the funding is
        // verified. This also removes the 'employer_sponsored' value this
        // page used to post to the checkout route — that route's enum only
        // accepts 'employer' and answered 400.
        goFundedApplication();
        setEnrolling(false);
        return;
      } else {
        // Free program (no price): the only path that still posts to the
        // checkout route from here. Priced undecided enrollments were
        // stopped by the guard above, so this branch never defaults a
        // priced program to a funding source the applicant never chose
        // (the old code silently defaulted them to 'wioa').
        const response = await fetch('/api/programs/enroll/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            program_id: program?.id || programId,
            funding_source: 'self_pay',
          }),
        });

        const data = await response.json();

        if (response.status === 401 && data.code === 'account_required') {
          signInToContinue();
          return;
        }

        if (!response.ok) {
          throw new Error(
            data.error || 'Enrollment could not be completed. Please contact Elevate.',
          );
        }

        if (data.url) {
          // Enrollment completion redirects straight to its destination —
          // it is never presented with payment copy (Phase 3.2 flag 3).
          window.location.href = data.url;
          return;
        }

        throw new Error(
          data.error ||
            'Enrollment checkout did not return a redirect URL. Please try again or contact support.',
        );
      }
    } catch (error: any) {
      setMessage(`Error: ${error.message}`);
    } finally {
      setEnrolling(false);
    }
  };

  if (loading) {
    return (
      <div
        className="min-h-screen bg-slate-50 flex items-center justify-center"
        role="status"
        aria-live="polite"
      >
        <div className="text-center">
          <div
            className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"
            aria-hidden="true"
          ></div>
          <p className="text-slate-600">Loading program details...</p>
          <span className="sr-only">Loading program information, please wait</span>
        </div>
      </div>
    );
  }

  if (loadError || !program) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center">
          <AlertCircle className="w-16 h-16 text-red-500 mx-auto mb-4" />
          <h2 className="text-2xl font-bold text-slate-900 mb-2">Program details unavailable</h2>
          <p role="alert" className="text-slate-600">{loadError || 'This program is currently unavailable.'}</p>
          <button type="button" onClick={() => void loadProgram()} className="mt-4 rounded-lg bg-blue-700 px-5 py-3 font-bold text-white">Try again</button>
          <a href="/apply/student/form" className="mt-4 block font-bold text-blue-800 underline">Open the standard intake application</a>
        </div>
      </div>
    );
  }

  if (!onlineSchoolProgram && verifiedPayment && verifiedPayment.programSlug === program.slug) {
    return <main className="min-h-screen bg-slate-50 px-4 py-10"><PaidEnrollmentHandoff payment={verifiedPayment} onVerify={() => void verifyPayment()} /></main>;
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Breadcrumbs */}
      <div className="bg-slate-50 border-b">
        <div className="max-w-6xl mx-auto px-4 py-3">
          <Breadcrumbs
            items={[{ label: 'Enroll', href: '/enroll' }, { label: program?.name || 'Program' }]}
          />
        </div>
      </div>

      <div className="py-4 sm:py-8 md:py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mx-auto">
          <div className="bg-white shadow-lg rounded-lg overflow-hidden">
            <div className="bg-slate-700 px-4 sm:px-6 md:px-8 py-6 sm:py-8 md:py-12 text-white">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 mb-3 sm:mb-4">
                <BookOpen className="w-10 h-10 sm:w-12 sm:h-12" />
                <div>
                  <div className="flex items-center gap-3 flex-wrap">
                    <h1 className="text-2xl sm:text-3xl font-bold">Full Enrollment Application — {program.name}</h1>
                    {program.is_free === true ? (
                      <span className="px-3 py-1 bg-brand-green-500 text-white text-sm font-bold rounded-full">
                        FREE
                      </span>
                    ) : workforceFundingOfferedFor(program.slug) ? (
                      <span className="px-3 py-1 bg-brand-green-500 text-white text-sm font-bold rounded-full">
                        FREE with WIOA/WRG
                      </span>
                    ) : program.price || program.total_cost ? (
                      <span className="px-3 py-1 bg-white/20 text-slate-900 text-sm font-bold rounded-full">
                        ${(program.price || program.total_cost || 0).toLocaleString()}
                      </span>
                    ) : null}
                  </div>
                  {program.duration_weeks !== null && program.duration_weeks > 0 && (
                    <p className="text-blue-100 mt-1 text-sm sm:text-base">
                      Duration: {program.duration_weeks} weeks
                    </p>
                  )}
                </div>
              </div>
              <p className="text-base sm:text-lg text-blue-50">{program.description}</p>
              {workforceFundingOfferedFor(program.slug) && (program.price || program.total_cost) && (
                <p className="text-sm text-blue-200 mt-2">
                  Self-pay option: ${(program.price || program.total_cost || 0).toLocaleString()}
                </p>
              )}
            </div>

            <div className="p-4 sm:p-6 md:p-8">
              {!onlineSchoolProgram && !program.is_free && (program.price || program.total_cost) ? (
                <fieldset className="mb-6 rounded-xl border border-blue-200 bg-blue-50 p-5">
                  <legend className="px-1 text-xl font-bold">How will you fund this program?</legend>
                  <p className="mt-2">Choose your funding path first. A deposit is required only if you are self-paying. Funded applications require Admissions review — no deposit is asked while your funding is verified. Complete orientation, required documents, and any required Host Shop placement before training starts.</p>
                  <div className="mt-4 grid gap-3">
                    {workforceFundingOfferedFor(program.slug) ? (
                    <label className={`flex cursor-pointer items-start gap-3 rounded-xl border-2 bg-white p-4 ${fundingPath === 'funded' ? 'border-blue-600' : 'border-slate-200'}`}>
                      <input type="radio" name="funding-path" value="funded" checked={fundingPath === 'funded'} onChange={() => setFundingPath('funded')} className="mt-1" />
                      <span><span className="font-bold text-slate-950">Workforce funding reviewed by Admissions</span><span className="mt-1 block text-sm text-slate-700">No deposit. Submit your application and Admissions will review it and coordinate with your funding agency.</span></span>
                    </label>
                    ) : null}
                    <label className={`flex cursor-pointer items-start gap-3 rounded-xl border-2 bg-white p-4 ${fundingPath === 'employer' ? 'border-blue-600' : 'border-slate-200'}`}>
                      <input type="radio" name="funding-path" value="employer" checked={fundingPath === 'employer'} onChange={() => setFundingPath('employer')} className="mt-1" />
                      <span><span className="font-bold text-slate-950">Employer sponsored</span><span className="mt-1 block text-sm text-slate-700">No deposit. Submit your application and Admissions will verify the sponsorship with your employer.</span></span>
                    </label>
                    <label className={`flex cursor-pointer items-start gap-3 rounded-xl border-2 bg-white p-4 ${fundingPath === 'self_pay' ? 'border-blue-600' : 'border-slate-200'}`}>
                      <input type="radio" name="funding-path" value="self_pay" checked={fundingPath === 'self_pay'} onChange={() => setFundingPath('self_pay')} className="mt-1" />
                      <span><span className="font-bold text-slate-950">Self-pay</span><span className="mt-1 block text-sm text-slate-700">Pay the required deposit or tuition. Once payment and active access are verified, open your dashboard and complete your full enrollment application as a follow-up.</span></span>
                    </label>
                  </div>
                  <a className="mt-3 inline-block font-bold underline" href={`/apply/student?program=${encodeURIComponent(program.slug || programId)}&intent=inquiry`}>Only requesting information? Use the Intake Application.</a>
                </fieldset>
              ) : !onlineSchoolProgram ? <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 p-5">
                <h2 className="text-xl font-bold">Self-pay enrollment</h2>
                <p className="mt-2">Pay the required deposit or tuition. Once payment and active access are verified, open your dashboard and complete your full enrollment application as a follow-up. Funded applications require Admissions review. Complete orientation, required documents, and any required Host Shop placement before training starts.</p>
                <a className="mt-3 inline-block font-bold underline" href={`/apply/student?program=${encodeURIComponent(program.slug || programId)}&intent=inquiry`}>Only requesting information? Use the Intake Application.</a>
              </div> : null}
              {(fundingPath === 'funded' || fundingPath === 'employer') && !program.is_free && (program.price || program.total_cost) ? (
                <div className="mb-6 rounded-xl border border-green-300 bg-green-50 p-5">
                  <h2 className="text-xl font-bold">No deposit required</h2>
                  <p className="mt-2">Continue to the full application. It will be submitted to Admissions for review{fundingPath === 'employer' ? ' while we verify your employer sponsorship' : ' while we verify your funding with the agency'}. You will not be asked for payment on this path.</p>
                </div>
              ) : null}
              {paymentUrl && <div className="mb-6 rounded-xl border border-green-300 p-5">
                <a href={paymentUrl} target="_blank" rel="noopener noreferrer" className="block font-bold underline">Open secure payment checkout</a>
                <button type="button" onClick={() => void verifyPayment()} className="mt-4 rounded-xl bg-blue-700 px-5 py-3 font-bold text-white">I have paid — check dashboard access</button>
                <p className="mt-2 text-sm">Once the payment provider confirms payment, this page will show your dashboard access and application next steps. No separate invoice request is needed.</p>
              </div>}
              {message && (
                <div
                  className={`mb-4 sm:mb-6 p-3 sm:p-4 rounded-lg flex items-start gap-2 sm:gap-3 text-sm sm:text-base ${
                    message.includes('Error')
                      ? 'bg-red-50 text-red-800 border border-red-200'
                      : message.includes('successful')
                        ? 'bg-brand-green-50 text-brand-green-800 border border-brand-green-200'
                        : 'bg-blue-50 text-blue-800 border border-blue-200'
                  }`}
                >
                  {message.includes('Error') ? (
                    <AlertCircle className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0 mt-0.5" />
                  )}
                  <span>{message}</span>
                </div>
              )}

              {eligibility && !eligibility.can_enroll && (
                <div className="mb-4 sm:mb-6 p-3 sm:p-4 bg-yellow-50 border border-yellow-200 rounded-lg flex items-start gap-2 sm:gap-3">
                  <AlertCircle className="w-4 h-4 sm:w-5 sm:h-5 text-yellow-600 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium text-yellow-900 text-sm sm:text-base">
                      Cannot Enroll
                    </p>
                    <p className="text-yellow-800 text-xs sm:text-sm mt-1">{eligibility.reason}</p>
                  </div>
                </div>
              )}

              {program.requires_license && (
                <div className="mb-4 sm:mb-6">
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    License Key *
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                      <Key className="h-4 w-4 sm:h-5 sm:w-5 text-slate-400" />
                    </div>
                    <input
                      type="text"
                      value={licenseKey}
                      onChange={(e) => {
                        setLicenseKey(e.target.value);
                        if (e.target.value) checkEligibility(program.id);
                      }}
                      placeholder="Enter your license key"
                      className="block w-full pl-9 sm:pl-10 pr-3 py-2 sm:py-3 text-sm sm:text-base border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    />
                  </div>
                  <p className="mt-2 text-xs sm:text-sm text-slate-500">
                    This program requires a valid license key to enroll
                  </p>
                </div>
              )}

              <div className="bg-slate-50 rounded-lg p-4 sm:p-6 mb-4 sm:mb-6">
                <h3 className="font-semibold text-slate-900 mb-3 sm:mb-4 text-base sm:text-lg">
                  What You'll Get:
                </h3>
                <ul className="space-y-2 sm:space-y-3">
                  <li className="flex items-start gap-2 sm:gap-3">
                    <CheckCircle className="w-4 h-4 sm:w-5 sm:h-5 text-brand-green-500 flex-shrink-0 mt-0.5" />
                    <span className="text-slate-700 text-sm sm:text-base">
                      Full access to course materials
                    </span>
                  </li>
                  <li className="flex items-start gap-2 sm:gap-3">
                    <CheckCircle className="w-4 h-4 sm:w-5 sm:h-5 text-brand-green-500 flex-shrink-0 mt-0.5" />
                    <span className="text-slate-700 text-sm sm:text-base">
                      Interactive lessons and assessments
                    </span>
                  </li>
                  <li className="flex items-start gap-2 sm:gap-3">
                    <CheckCircle className="w-4 h-4 sm:w-5 sm:h-5 text-brand-green-500 flex-shrink-0 mt-0.5" />
                    <span className="text-slate-700 text-sm sm:text-base">
                      Certificate upon completion
                    </span>
                  </li>
                  <li className="flex items-start gap-2 sm:gap-3">
                    <CheckCircle className="w-4 h-4 sm:w-5 sm:h-5 text-brand-green-500 flex-shrink-0 mt-0.5" />
                    <span className="text-slate-700 text-sm sm:text-base">Instructor support</span>
                  </li>
                </ul>
              </div>

              {!program.is_free && (program.price || program.total_cost) && fundingPath === 'self_pay' ? (
                <>
                  {/* Owner requirement (Jan 2, 2027): the autopay disclosure
                      is shown on the self-pay path BEFORE the deposit is
                      paid. Funded paths never render this branch, so
                      agency-funded applicants never see it. */}
                  <div className="mb-6">
                    <AutopayRequirementNotice programSlug={programSlug} tuitionCents={tuitionCents} />
                  </div>
                  <fieldset className="mb-6 rounded-xl border border-slate-200 bg-white p-4">
                    <legend className="px-1 font-black text-slate-950">
                      Who is the invoice for?
                    </legend>
                    <p className="mt-2 text-sm text-slate-600">
                      QuickBooks uses the email on your signed-in Elevate account. Sign in to continue; your account email will be filled in securely.
                    </p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <label className="grid gap-1 text-sm font-semibold text-slate-700">
                        Your name
                        <input
                          type="text"
                          autoComplete="name"
                          required
                          value={payerName}
                          onChange={(event) => setPayerName(event.target.value)}
                          className="rounded-lg border border-slate-300 px-3 py-3 text-base font-normal text-slate-950 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                        />
                      </label>
                      <label className="grid gap-1 text-sm font-semibold text-slate-700">
                        Email for invoice
                        <input
                          type="email"
                          autoComplete="email"
                          required
                          value={payerEmail}
                          readOnly
                          className="rounded-lg border border-slate-300 px-3 py-3 text-base font-normal text-slate-950 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                        />
                      </label>
                    </div>
                  </fieldset>
                  <fieldset className="mb-6 rounded-xl border border-slate-200 bg-white p-4">
                    <legend className="px-1 font-black text-slate-950">
                      How would you like to pay?
                    </legend>
                    <label className="mt-3 flex items-center gap-3">
                      <input
                        type="radio"
                        name="payment-method"
                        value="quickbooks"
                        checked={paymentMethod === 'quickbooks'}
                        onChange={() => setPaymentMethod('quickbooks')}
                      />{' '}
                      Pay online through QuickBooks
                    </label>
                    <label className="mt-3 flex items-center gap-3">
                      <input
                        type="radio"
                        name="payment-method"
                        value="affirm"
                        checked={paymentMethod === 'affirm'}
                        onChange={() => setPaymentMethod('affirm')}
                      />{' '}
                      Apply for Affirm Buy Now, Pay Later
                    </label>
                    <p className="mt-3 text-sm text-slate-600">
                      Affirm approval and repayment terms are determined by Affirm. Your payment is
                      recorded against your Elevate QuickBooks invoice.
                    </p>
                  </fieldset>
                  {!onlineSchoolProgram && paymentMethod !== 'affirm' ? (
                    <fieldset className="mb-4 rounded-xl border border-slate-200 bg-white p-4 sm:mb-6">
                      <legend className="px-1 text-sm font-black text-slate-950">
                        Payment schedule
                      </legend>
                      <div className="mt-2 grid gap-3 sm:grid-cols-2">
                        <label
                          className={`cursor-pointer rounded-xl border-2 p-4 ${
                            paymentPlan === 'full'
                              ? 'border-blue-600 bg-blue-50'
                              : 'border-slate-200'
                          }`}
                        >
                          <input
                            type="radio"
                            name="payment-plan"
                            value="full"
                            checked={paymentPlan === 'full'}
                            onChange={() => setPaymentPlan('full')}
                            className="mr-2"
                          />
                          <span className="font-bold text-slate-950">Pay in full</span>
                          <span className="mt-1 block text-xs text-slate-600">
                            One secure payment
                          </span>
                        </label>
                        <label
                          className={`cursor-pointer rounded-xl border-2 p-4 ${
                            paymentPlan === 'installments'
                              ? 'border-blue-600 bg-blue-50'
                              : 'border-slate-200'
                          }`}
                        >
                          <input
                            type="radio"
                            name="payment-plan"
                            value="installments"
                            checked={paymentPlan === 'installments'}
                            onChange={() => setPaymentPlan('installments')}
                            className="mr-2"
                          />
                          <span className="font-bold text-slate-950">Deposit + payment plan</span>
                          <span className="mt-1 block text-xs text-slate-600">
                            $ {((/apprentice/i.test(program.slug || '') && Number.isFinite(downPaymentCents(downPayment)) ? downPaymentCents(downPayment) : getInitialProgramInvoiceCents(program.slug || '', Math.round(Number(program.price ?? program.total_cost ?? 0) * 100))) / 100).toLocaleString()} down; remaining tuition billed separately
                          </span>
                        </label>
                      </div>
                      {/apprentice/i.test(program.slug || '') && paymentPlan === 'installments' ? (
                        <div className="mt-4"><ProgramDepositCalculator slug={program.slug!} tuitionCents={Math.round(Number(program.price ?? program.total_cost) * 100)} value={downPayment} onChange={setDownPayment} /></div>
                      ) : null}
                      <p className="mt-3 text-xs leading-5 text-slate-600">
                        QuickBooks shows the online card or ACH methods enabled for your invoice.
                        This installment schedule is not third-party BNPL.
                      </p>
                    </fieldset>
                  ) : (
                    <p className="mb-4 text-sm font-bold">
                      Tuition must be confirmed before class registration. Eligible learners can
                      request Affirm Buy Now, Pay Later for their Elevate invoice; approval and
                      repayment terms are determined by Affirm.
                    </p>
                  )}

                  {!onlineSchoolProgram ? (
                    <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-4 sm:mb-6">
                      <label
                        htmlFor="enrollment-coupon"
                        className="flex items-center gap-2 text-sm font-black text-blue-950"
                      >
                        <Tag className="h-5 w-5 text-blue-700" /> Coupon or promotion code
                      </label>
                      <input
                        id="enrollment-coupon"
                        type="text"
                        value={couponCode}
                        onChange={(event) => setCouponCode(event.target.value.toUpperCase())}
                        placeholder="Enter coupon code"
                        autoComplete="off"
                        className="mt-3 block w-full rounded-lg border border-blue-300 bg-white px-3 py-3 font-semibold uppercase tracking-wide text-slate-950 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                      />
                      <p className="mt-2 text-xs leading-5 text-blue-800">
                        Active Elevate codes are validated securely before the QuickBooks invoice is
                        created. For partner programs, a coupon can reduce only Elevate&apos;s
                        portion; the training provider&apos;s approved share remains protected.
                      </p>
                    </div>
                  ) : null}
                </>
              ) : null}

              {/apprentice/i.test(program.slug || '') && (
                <section aria-labelledby="apprenticeship-disclosure-heading" className="mb-6 rounded-xl border-2 border-blue-800 bg-blue-50 p-5 text-slate-950">
                  <h2 id="apprenticeship-disclosure-heading" className="text-xl font-black">Read before enrolling: apprenticeship terms and licensing</h2>
                  <p className="mt-3 text-sm leading-6">This is a workplace-based apprenticeship, not a traditional full-time beauty school. You complete structured online related technical instruction and supervised on-the-job training at a confirmed approved host location. A host-shop placement and supervising professional must be approved before hands-on training begins.</p>
                  <p className="mt-3 text-sm leading-6">Indiana beauty-school pathways differ: cosmetology school generally requires 1,500 school hours and covers broad beauty services; manicuring school generally requires 450 school hours and focuses on nails. A qualifying U.S. Department of Labor registered apprenticeship is a separate training pathway recognized in Indiana. Completing training does not automatically grant a state license. The Indiana licensing board determines eligibility and examination requirements. <a href="https://www.in.gov/pla/professions/cosmetology-and-barber-home/cosmetology-and-barber-licensing-information/" target="_blank" rel="noopener noreferrer" className="font-semibold underline">Review Indiana licensing requirements</a>.</p>
                  <p className="mt-3 text-sm leading-6">Tuition covers program instruction and training administration; it is not a personal-expense allowance. Apprentices are responsible for their own required tools, supplies, transportation and personal expenses. {/nail/i.test(program.slug || '') && <strong>No starter kit is supplied with the Nail Technician Apprenticeship.</strong>} Your program-specific required materials and any examination or licensing fees must be reviewed separately.</p>
                  <p className="mt-3 text-sm leading-6"><strong>Payment choices:</strong> Pay full tuition, or pay the displayed initial deposit and arrange the remaining balance under the school's installment schedule. For most apprenticeship programs this is three monthly remaining-balance payments; barbering may have different terms. QuickBooks installment payments are not Buy Now, Pay Later. Affirm, when offered, is separate third-party financing subject to the provider's decision and terms. Check the precise amount, balance, schedule and any fees before paying.</p>
                  <p className="mt-3 text-sm leading-6">{fundingPath === 'employer' || fundingPath === 'funded'
                    ? 'Submit your application for Admissions review. Funding must be verified before activation.'
                    : 'After your self-pay deposit or tuition payment is verified, use the same account to submit your full enrollment application and activate dashboard access.'} Complete orientation, required documents, and Host Shop placement before training starts.</p>
                  <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-blue-300 bg-white p-4 text-sm font-semibold">
                    <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-blue-700" checked={apprenticeshipDisclosureAccepted} onChange={(event) => {
                      setApprenticeshipDisclosureAccepted(event.target.checked);
                      if (event.target.checked && message?.startsWith('Please review and acknowledge')) setMessage('');
                    }} />
                    <span>I have reviewed the differences between school and apprenticeship training, payment choices, licensing, and what materials I must provide.</span>
                  </label>
                </section>
              )}

              <div className="flex flex-col sm:flex-row gap-3 sm:gap-4">
                <button
                  onClick={(fundingPath === 'funded' || fundingPath === 'employer') && !program?.is_free && (program?.price || program?.total_cost) ? goFundedApplication : handleEnroll}
                  disabled={enrolling}
                  className="flex-1 flex items-center justify-center gap-2 px-4 sm:px-6 py-2.5 sm:py-3 text-sm sm:text-base bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {enrolling ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 sm:h-5 sm:w-5 border-b-2 border-white"></div>
                      Processing...
                    </>
                  ) : (
                    <>
                      {(fundingPath === 'funded' || fundingPath === 'employer') && !program?.is_free && (program?.price || program?.total_cost)
                        ? 'Continue to funded application'
                        : program?.is_free === true
                          ? 'Complete Enrollment'
                          : program?.price || program?.total_cost
                            ? fundingPath === 'self_pay'
                              ? 'Continue to Secure Payment'
                              : 'Choose a funding path to continue'
                            : 'Complete Enrollment'}
                      <ArrowRight className="w-4 h-4 sm:w-5 sm:h-5" />
                    </>
                  )}
                </button>
                <button
                  onClick={() => router.back()}
                  className="px-4 sm:px-6 py-2.5 sm:py-3 text-sm sm:text-base border border-slate-300 text-slate-700 font-semibold rounded-lg hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
