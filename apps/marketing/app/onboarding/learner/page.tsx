import { PUBLIC_CONTACT_PHONE } from '@/lib/config/public-contact-phone';
import { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import {
  BookOpen,
  FileText,
  CreditCard,
  Calendar,
  User,
  ArrowRight,
  Phone,
  Mail,
  HelpCircle,
  ClipboardCheck,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import UltraVideoPlayer from '@/components/video/UltraVideoPlayer';
import { logger } from '@/lib/logger';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getRoleDestination } from '@/lib/auth/role-destinations';
import { hasAuthorizedLearnerOnboarding } from '@/lib/enrollment/onboarding-access';
import { resolveFundingStep } from '@/lib/onboarding/step-state';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const metadata: Metadata = {
  robots: { index: false },
  title: 'Student Onboarding',
  description: 'Complete your student onboarding to get started with your training program.',
};

export const dynamic = 'force-dynamic';

interface OnboardingStep {
  id: string;
  title: string;
  description: string;
  href: string;
  icon: any;
  image: string;
  imageAlt: string;
  required: boolean;
}

const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'profile',
    title: 'Complete Your Profile',
    description: 'Add your contact information so we can support you throughout the program.',
    href: 'https://app.elevateforhumanity.org/lms/profile',
    icon: User,
    image: '/images/pages/career-services-page-2.jpg',
    imageAlt: `Student completing profile at ${PLATFORM_DEFAULTS.orgName}`,
    required: true,
  },
  {
    id: 'verify-identity',
    title: 'Verify Your Identity',
    description:
      'Confirm your identity with a government-issued ID and selfie verification. We still ask for this, but it will not hold up your enrollment or course access.',
    href: '/onboarding/learner/verify-identity',
    icon: ShieldCheck,
    image: '/images/pages/admin-employers-onboarding-hero.webp',
    imageAlt: 'Identity verification process',
    // Owner policy (Dec 7, 2026): requested and tracked, never gating.
    required: false,
  },
  {
    id: 'documents',
    title: 'Upload Required Documents',
    description:
      'Submit your government-issued ID, proof of Indiana residency, and proof of income (if applying for WIOA funding).',
    href: '/onboarding/learner/documents',
    icon: FileText,
    image: '/images/pages/adult-learner.webp',
    imageAlt: 'Document submission process',
    required: true,
  },
  {
    id: 'funding',
    title: 'Confirm Funding Source',
    description:
      'Review and confirm how your training will be funded — WIOA, Workforce Ready Grant, employer sponsorship, or self-pay.',
    href: '/onboarding/learner/funding',
    icon: CreditCard,
    image: '/images/pages/learner-page-1.webp',
    imageAlt: 'Funding and financial aid options',
    required: true,
  },
  {
    id: 'schedule',
    title: 'Select Your Schedule',
    description:
      'Choose your cohort start date and class schedule. Day and evening options available.',
    href: '/onboarding/learner/schedule',
    icon: Calendar,
    image: '/images/pages/suboffice-onboarding-page-1.webp',
    imageAlt: 'Training classroom schedule selection',
    required: true,
  },
  {
    id: 'agreements',
    title: 'Sign Enrollment Agreement',
    description:
      'Review and sign your enrollment agreement covering program terms, attendance policy, and your rights as a student.',
    href: '/onboarding/learner/agreements',
    icon: ClipboardCheck,
    image: '/images/pages/career-services-page-11.webp',
    imageAlt: 'Signing enrollment agreement',
    required: true,
  },
  {
    id: 'handbook',
    title: 'Acknowledge Student Handbook',
    description:
      'Read and acknowledge the student handbook covering attendance, dress code, conduct, and grievance procedures.',
    href: '/onboarding/learner/handbook',
    icon: BookOpen,
    image: '/images/pages/career-services-page-1.webp',
    imageAlt: 'Student handbook',
    required: true,
  },
  {
    id: 'orientation',
    title: 'Complete Orientation',
    description:
      'Review program policies and complete your orientation to get ready for your first day.',
    href: '/onboarding/learner/orientation',
    icon: BookOpen,
    image: '/images/pages/career-services-page-10.webp',
    imageAlt: 'Students in orientation session',
    required: true,
  },
];

export default async function LearnerOnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>;
}) {
  const { checkout } = await searchParams;
  const sessionClient = await createClient();

  const verifiedSession = await getVerifiedUser(sessionClient);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) {
    redirect('/login?redirect=/onboarding/learner');
  }

  // Use admin client for all data queries — bypasses RLS so new accounts
  // whose profile row hasn't been created yet don't throw PGRST116
  const supabase = await requireAdminClient();

  // Role check: program holders, employers, and instructors have their own
  // onboarding flows — redirect them before running the student gate logic.
  const { data: roleCheck } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (['program_holder', 'site_coordinator'].includes(String(roleCheck?.role || ''))) {
    redirect('https://app.elevateforhumanity.org/program-holder/onboarding');
  }
  if (roleCheck?.role === 'employer') {
    redirect('/onboarding/employer');
  }
  if (roleCheck?.role === 'instructor') {
    redirect(getRoleDestination('instructor'));
  }

  // Fetch all data in parallel
  const [
    profileResult,
    enrollmentResult,
    applicationResult,
    docCountResult,
    agreementsResult,
    handbookResult,
    idDocResult,
    orientationResult,
  ] = await Promise.all([
    supabase
      .from('profiles')
      .select(
        '*, onboarding_completed, funding_confirmed, funding_source, orientation_completed, schedule_selected, enrollment_status, full_name, first_name, last_name, phone, address',
      )
      .eq('id', user.id)
      .maybeSingle(),
    supabase
      .from('program_enrollments')
      .select('id, program_id, program_slug, status, enrollment_state, payment_status, funding_source, funding_verified, revoked_at, cancelled_at, suspended_at, refunded_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    // Pending applications require an explicitly authorized onboarding enrollment.
    supabase
      .from('applications')
      .select('id, status, program_interest')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from('documents').select('document_type', { count: 'exact' }).eq('user_id', user.id),
    supabase
      .from('license_agreement_acceptances')
      .select('agreement_key:agreement_type')
      .eq('user_id', user.id),
    supabase.from('handbook_acknowledgments').select('id').eq('user_id', user.id).limit(1),
    // Check identity via documents table (id_verifications has no user_id column)
    supabase
      .from('documents')
      .select('id, status')
      .eq('user_id', user.id)
      .eq('document_type', 'photo_id')
      .limit(1)
      .maybeSingle(),
    // A row alone is not completion: the cosmetology program page records
    // visit-only rows (visited_at set, completed_at NULL). Only a row with
    // a completion timestamp counts.
    supabase.from('orientation_completions').select('completed_at')
      .eq('user_id', user.id).eq('orientation_type', 'learner')
      .not('completed_at', 'is', null).order('completed_at', { ascending: true }).limit(1),
  ]);

  const profile = profileResult.data;
  const enrollment = enrollmentResult.data;
  const application = applicationResult.data;
  const docCount = docCountResult.count || 0;

  // Students who have paid: send directly to orientation, skip generic checklist.
  // Only redirect if payment is confirmed — payment_status must not be 'pending'.
  // Students with payment_status='pending' must go through the payment flow first.
  if (
    enrollment?.program_slug === 'barber-apprenticeship' &&
    enrollment?.status !== 'pending' &&
    enrollment?.payment_status !== 'pending'
  ) {
    if (!profile?.orientation_completed) {
      redirect(`/programs/${enrollment.program_slug}/orientation`);
    } else {
      redirect('https://app.elevateforhumanity.org/apprentice');
    }
  }

  // Barber student who hasn't paid yet — send to the payment/apply page
  if (
    enrollment?.program_slug === 'barber-apprenticeship' &&
    enrollment?.payment_status === 'pending'
  ) {
    redirect(`/programs/${enrollment.program_slug}/apply?type=apprentice&returning=1`);
  }

  // An authorized onboarding enrollment can collect information while its
  // application or funding is reviewed. It does not grant coursework access.
  const onboardingAuthorized = hasAuthorizedLearnerOnboarding(enrollment);
  const PENDING_STATUSES = new Set([
    'pending',
    'pending_admin_review',
    'submitted',
    'in_review',
    'under_review',
    'pending_workone',
    'waitlisted',
    'funding_review',
  ]);
  // paid/ready_to_enroll/approved all mean payment received — do not block
  const applicationPending = !onboardingAuthorized && application && PENDING_STATUSES.has(application.status);
  // No application on record at all — user navigated here directly without applying
  const noApplication = !application && !onboardingAuthorized && profile?.enrollment_status !== 'active';
  const signedAgreementTypes = new Set(
    (agreementsResult.data || []).map((a: any) => a.agreement_key),
  );
  // The LMS signing flow records the handbook as an agreement acceptance
  // and the step handler stamps profiles.handbook_acknowledged_at; this
  // page's own flow records handbook_acknowledgments. Honor all three so
  // the step agrees with whichever surface the learner used.
  const handbookAcknowledged =
    (handbookResult.data?.length || 0) > 0 ||
    Boolean((profile as { handbook_acknowledged_at?: string | null } | null)?.handbook_acknowledged_at) ||
    signedAgreementTypes.has('handbook');
  // Identity verified if user has uploaded a photo_id document
  const identityVerified = !!idDocResult.data;
  const orientationDone =
    !!profile?.orientation_completed ||
    (orientationResult.data ?? []).some((row) => Boolean(row.completed_at));

  // Resolve program display name — try programs table first (canonical), then
  // apprenticeship_programs (FK target for older enrollments), then fall back to slug.
  let enrollmentProgramName: string | null = null;
  if (enrollment?.program_id) {
    // Try canonical programs table first
    const { data: canonicalProg } = await supabase
      .from('programs')
      .select('title')
      .eq('id', enrollment.program_id)
      .maybeSingle();

    if (canonicalProg?.title) {
      enrollmentProgramName = canonicalProg.title;
    } else {
      // Fall back to apprenticeship_programs (legacy FK target)
      const { data: apProg } = await supabase
        .from('apprenticeship_programs')
        .select('name')
        .eq('id', enrollment.program_id)
        .maybeSingle();
      enrollmentProgramName = apProg?.name ?? null;
    }
  }

  // Last resort: humanise the slug from the enrollment row
  if (!enrollmentProgramName && enrollment?.program_slug) {
    enrollmentProgramName = enrollment.program_slug
      .split('-')
      .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }

  // Determine completed steps from real DB state
  const completedSteps: string[] = [];

  if (orientationDone) completedSteps.push('orientation');

  if (profile?.full_name && profile?.phone) {
    completedSteps.push('profile');
  } else if (profile?.first_name && profile?.last_name && profile?.phone) {
    completedSteps.push('profile');
  }

  if (docCount > 0) {
    completedSteps.push('documents');
  }

  // Identity verification has a step card but is non-gating (owner policy,
  // Dec 7, 2026): record it as complete when it is done so the card and the
  // next-step pointer reflect reality, but never let it block completion —
  // see the gating-steps computation below.
  if (identityVerified) {
    completedSteps.push('verify-identity');
  }

  if (handbookAcknowledged) {
    completedSteps.push('handbook');
  }

  if (signedAgreementTypes.size > 0) {
    completedSteps.push('agreements');
  }

  // Funding is satisfied by the learner's own confirmation OR by staff-
  // verified state funding on the enrollment (WIOA/WRG/WorkOne/JRI with
  // funding_verified=true). A verified state-funded learner has nothing
  // to confirm and must never see this step as outstanding (owner
  // directive, Dec 8, 2026). Staff-side verification is untouched.
  const fundingState = resolveFundingStep({
    profileFundingConfirmed: profile?.funding_confirmed,
    enrollmentFundingSource: enrollment?.funding_source,
    enrollmentFundingVerified: enrollment?.funding_verified,
  });
  if (fundingState.complete) {
    completedSteps.push('funding');
  }

  if (profile?.schedule_selected) {
    completedSteps.push('schedule');
  }

  // Onboarding completion is computed over the gating steps only:
  // 'verify-identity' is excluded, so a student who finishes every other
  // step completes onboarding with the photo left as an outstanding
  // to-do (owner policy, Dec 7, 2026).
  const gatingSteps = ONBOARDING_STEPS.filter((s) => s.id !== 'verify-identity');
  const completedGatingSteps = gatingSteps.filter((s) => completedSteps.includes(s.id));
  const progress = Math.round((completedGatingSteps.length / gatingSteps.length) * 100);
  const allComplete = completedGatingSteps.length === gatingSteps.length;

  const isOnboardingComplete = allComplete || profile?.onboarding_completed;

  // When all steps are complete, mark onboarding done and notify admin.
  // Do NOT auto-grant LMS access — admin reviews and grants access manually.
  let justCompleted = false;
  if (allComplete && !profile?.onboarding_completed) {
    try {
      // sendEmail suppressed — admin triggers manually

      // Mark onboarding complete — does NOT grant LMS access
      await supabase
        .from('profiles')
        .update({
          onboarding_completed: true,
          onboarding_completed_at: new Date().toISOString(),
        })
        .eq('id', user.id);

      justCompleted = true;

      const emailAddr = profile?.email || user.email || '';
      const firstName = profile?.first_name || profile?.full_name?.split(' ')[0] || 'Student';
      const resolvedProgramName = enrollmentProgramName || 'your training program';
      const siteUrlInner = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;

      // Send student confirmation email
      if (emailAddr) {
        const { sendWelcomeEmail } = await import('@/lib/email/resend');
        await sendWelcomeEmail({
          email: emailAddr,
          name: firstName,
          programName: resolvedProgramName,
          dashboardUrl: `${siteUrlInner}/learner/dashboard`,
        }).catch((err: Error) => logger.warn('[onboarding] Welcome email failed (non-fatal)', err));
      }

      // Notify admin of new completed onboarding
      const adminEmail = process.env.ADMIN_EMAIL || `admin@${PLATFORM_DEFAULTS.canonicalDomain}`;
      const { sendEmail } = await import('@/lib/email/resend');
      await sendEmail({
        to: adminEmail,
        subject: `New student onboarding complete — ${firstName}`,
        html: `<p><strong>${firstName}</strong> (${emailAddr}) has completed all onboarding steps for <strong>${resolvedProgramName}</strong> and is awaiting LMS access.</p><p><a href="${siteUrlInner}/admin/enrollments">Review in Admin →</a></p>`,
      }).catch((err: Error) =>
        logger.warn('[onboarding] Admin notification failed (non-fatal)', err),
      );
    } catch (err) {
      logger.error('[onboarding] Completion failed', err as Error);
    }
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;
  const studentName = profile?.first_name || 'Student';
  const programName = enrollmentProgramName || 'your selected program';

  // Find next incomplete step — gating steps first, so the non-gating
  // identity step is only pointed to once everything else is done.
  const nextStep = gatingSteps.find((s) => !completedSteps.includes(s.id))
    ?? ONBOARDING_STEPS.find((s) => !completedSteps.includes(s.id));

  return (
    <div className="min-h-screen bg-white">
      <Breadcrumbs
        items={[{ label: 'Onboarding', href: '/onboarding' }, { label: 'Student Onboarding' }]}
      />

      {/* Payment confirmation banner — shown after Stripe checkout redirect */}
      {checkout === 'success' && (
        <div className="bg-brand-green-600 text-white px-4 py-4">
          <div className="max-w-6xl mx-auto flex items-start gap-3">
            <span className="text-2xl leading-none">✅</span>
            <div>
              <p className="font-bold text-lg leading-tight">Payment received — thank you!</p>
              <p className="text-brand-green-100 text-sm mt-0.5">
                Your enrollment is confirmed. Complete the steps below, then our team will review
                your documents and grant your LMS access — usually within 1 business day.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* VIDEO HERO — full bleed, no text on top */}
      <div
        className="relative w-full overflow-hidden"
        style={{ height: '55vh', minHeight: 280, maxHeight: 500 }}
      >
        <UltraVideoPlayer
          src="/videos/getting-started-hero.mp4"
          poster="/images/pages/onboarding-page-2.webp"
          className="absolute inset-0 w-full h-full object-cover"
        />
      </div>

      {/* Page header below video */}
      <section className="border-b border-slate-100">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <div className="max-w-2xl">
            <p className="text-brand-blue-600 text-sm font-semibold uppercase tracking-wider mb-1">
              Student Onboarding
            </p>
            <h1 className="text-3xl font-black text-slate-900 mb-2 leading-tight">
              Welcome to {PLATFORM_DEFAULTS.orgName}
            </h1>
            <p className="text-slate-500">
              {enrollmentProgramName
                ? `Complete your onboarding for ${enrollmentProgramName} to begin training.`
                : 'Complete these steps to finalize your enrollment and start your training program.'}
            </p>

            {/* Progress */}
            <div className="max-w-md mt-4">
              <div className="flex items-center justify-between text-sm mb-2">
                <span className="text-slate-500">
                  {completedGatingSteps.length} of {gatingSteps.length} steps complete
                </span>
                <span className="font-bold text-slate-700">{progress}%</span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-brand-blue-600 rounded-full transition-all duration-500"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        {/* Gate: no application on record */}
        {noApplication && (
          <div className="max-w-lg mx-auto text-center py-16">
            <div className="w-16 h-16 rounded-full bg-slate-100 flex items-center justify-center mx-auto mb-6">
              <ClipboardCheck className="w-8 h-8 text-slate-400" />
            </div>
            <h2 className="text-2xl font-bold text-slate-900 mb-3">Start with an application</h2>
            <p className="text-slate-500 mb-8">
              You need to submit an application and have it approved before you can begin
              onboarding. It only takes a few minutes.
            </p>
            <Link
              href="/apply/student"
              className="inline-flex items-center gap-2 px-8 py-4 bg-brand-blue-600 text-white rounded-xl font-bold hover:bg-brand-blue-700 transition"
            >
              Apply Now <ArrowRight className="w-4 h-4" />
            </Link>
            <p className="text-sm text-slate-400 mt-6">
              Already applied?{' '}
              <Link href="https://app.elevateforhumanity.org/lms/dashboard" className="underline text-slate-500 hover:text-slate-700">
                Check your application status
              </Link>
            </p>
          </div>
        )}

        {/* Gate: application submitted but not yet approved */}
        {applicationPending && !noApplication && (
          <div className="max-w-lg mx-auto text-center py-16">
            <div className="w-16 h-16 rounded-full bg-amber-50 flex items-center justify-center mx-auto mb-6">
              <Clock className="w-8 h-8 text-amber-500" />
            </div>
            <h2 className="text-2xl font-bold text-slate-900 mb-3">Application under review</h2>
            <p className="text-slate-500 mb-2">
              Your application for{' '}
              <strong>{application?.program_interest || 'your program'}</strong> has been received
              and is being reviewed by our team.
            </p>
            <p className="text-slate-500 mb-8">
              Onboarding unlocks once your application is approved. You&apos;ll receive an email
              when that happens — usually within 1 business day.
            </p>
            <Link
              href="https://app.elevateforhumanity.org/lms/dashboard"
              className="inline-flex items-center gap-2 px-8 py-4 bg-slate-900 text-white rounded-xl font-bold hover:bg-slate-700 transition"
            >
              Check Application Status <ArrowRight className="w-4 h-4" />
            </Link>
            <p className="text-sm text-slate-400 mt-6">
              Questions? Call{' '}
              <a href={PUBLIC_CONTACT_PHONE.href} className="underline">
                {PLATFORM_DEFAULTS.mainPhone}
              </a>
            </p>
          </div>
        )}

        {/* Main onboarding content — only shown when application is approved */}
        {
          !noApplication && !applicationPending && (
            <>
              {/* Enrollment approved — student can access courses */}
              {profile?.enrollment_status === 'active' && (
                <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 mb-10 flex flex-col sm:flex-row items-center gap-6">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden flex-shrink-0">
                    <Image sizes="100vw"
                      src="/images/pages/onboarding-page-1.webp"
                      alt="Enrollment approved"
                      width={80}
                      height={80}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex-1 text-center sm:text-left">
                    <h2 className="text-xl font-black text-slate-900 mb-1">Enrollment Approved</h2>
                    <p className="text-slate-500 text-sm">
                      Your enrollment has been approved. Access your courses and begin training.
                    </p>
                  </div>
                  <Link
                    href="https://app.elevateforhumanity.org/lms/dashboard"
                    className="inline-flex items-center gap-2 px-6 py-3 bg-brand-blue-600 text-white rounded-xl font-bold hover:bg-brand-blue-700 transition flex-shrink-0"
                  >
                    Go to Student Portal <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              )}

              {/* All steps just completed — pending admin review */}
              {justCompleted && (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 sm:p-8 mb-10 flex flex-col sm:flex-row items-center gap-6">
                  <div className="w-16 h-16 rounded-2xl bg-amber-100 flex items-center justify-center flex-shrink-0">
                    <ClipboardCheck className="w-8 h-8 text-amber-600" />
                  </div>
                  <div className="flex-1 text-center sm:text-left">
                    <h2 className="text-xl font-black text-slate-900 mb-1">
                      Onboarding Complete — Pending Review
                    </h2>
                    <p className="text-slate-500 text-sm">
                      All steps are done. Our team is reviewing your documents and will grant access
                      within 1 business day. Check your email for confirmation.
                    </p>
                  </div>
                  <Link
                    href="https://app.elevateforhumanity.org/lms/dashboard"
                    className="inline-flex items-center gap-2 px-6 py-3 bg-slate-900 text-white rounded-xl font-bold hover:bg-slate-700 transition flex-shrink-0"
                  >
                    View Dashboard <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              )}

              {/* Already completed — still waiting for access */}
              {!justCompleted && isOnboardingComplete && (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 sm:p-8 mb-10 flex flex-col sm:flex-row items-center gap-6">
                  <div className="w-16 h-16 rounded-2xl bg-amber-100 flex items-center justify-center flex-shrink-0">
                    <ClipboardCheck className="w-8 h-8 text-amber-600" />
                  </div>
                  <div className="flex-1 text-center sm:text-left">
                    <h2 className="text-xl font-black text-slate-900 mb-1">Onboarding Complete</h2>
                    <p className="text-slate-500 text-sm">
                      Your documents are under review. You'll receive an email once access is
                      granted. Questions? Call {PLATFORM_DEFAULTS.mainPhone}.
                    </p>
                  </div>
                  <Link
                    href="https://app.elevateforhumanity.org/lms/dashboard"
                    className="inline-flex items-center gap-2 px-6 py-3 bg-slate-900 text-white rounded-xl font-bold hover:bg-slate-700 transition flex-shrink-0"
                  >
                    View Dashboard <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              )}

              {/* Not yet complete — info banner */}
              {!isOnboardingComplete && (
                <div className="bg-brand-blue-50 border border-brand-blue-200 rounded-xl p-4 sm:p-5 mb-8 flex items-start gap-3">
                  <div className="w-8 h-8 rounded-lg bg-brand-blue-100 flex items-center justify-center flex-shrink-0 mt-0.5">
                    <BookOpen className="w-4 h-4 text-brand-blue-600" />
                  </div>
                  <div>
                    <p className="text-brand-blue-900 font-semibold text-sm">
                      Complete all steps to begin training
                    </p>
                    <p className="text-brand-blue-700 text-sm mt-0.5">
                      Each step takes 2-5 minutes. Once all steps are done, you&apos;ll be
                      automatically enrolled.
                    </p>
                  </div>
                </div>
              )}

              {/* Onboarding Steps */}
              <div className="space-y-3">
                {ONBOARDING_STEPS.map((step, index) => {
                  const isComplete = completedSteps.includes(step.id);
                  const isNext = nextStep?.id === step.id;
                  const Icon = step.icon;

                  return (
                    <div
                      key={step.id}
                      className={`group overflow-hidden rounded-2xl border transition-all bg-white ${
                        isNext ? 'border-brand-blue-300 shadow-sm' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row">
                        {/* Step image */}
                        <div className="relative w-full sm:w-44 h-36 sm:h-auto flex-shrink-0 overflow-hidden">
                          <Image
                            src={step.image}
                            alt={step.imageAlt}
                            fill
                            sizes="(max-width: 640px) 100vw, 176px"
                            className={`object-cover ${isComplete ? 'opacity-50 grayscale' : ''}`}
                          />
                          {/* Step number — plain white pill, no color */}
                          <div className="absolute top-3 left-3 w-7 h-7 rounded-full bg-white/90 backdrop-blur-sm flex items-center justify-center text-xs font-bold text-slate-700">
                            {index + 1}
                          </div>
                        </div>

                        {/* Step content */}
                        <div className="flex-1 p-5 flex flex-col justify-center">
                          <div className="flex items-start gap-3">
                            <div className="hidden sm:flex w-9 h-9 rounded-xl bg-white items-center justify-center flex-shrink-0">
                              <Icon className="w-4 h-4 text-slate-500" />
                            </div>
                            <div className="flex-1">
                              <div className="flex items-center gap-2 mb-1">
                                <h3 className="font-bold text-slate-900">{step.title}</h3>
                                {isComplete && (
                                  <span className="text-[10px] font-semibold uppercase tracking-wider bg-white text-slate-500 px-2 py-0.5 rounded-full">
                                    Done
                                  </span>
                                )}
                              </div>
                              <p className="text-slate-500 text-sm leading-relaxed mb-3">
                                {step.id === 'funding' && fundingState.satisfiedByVerifiedFunding && !profile?.funding_confirmed
                                  ? 'Your training funding has been verified — no confirmation is needed from you.'
                                  : step.description}
                              </p>

                              <Link
                                href={step.href}
                                className={`inline-flex items-center gap-2 text-sm font-semibold transition-colors ${
                                  isComplete
                                    ? 'text-slate-400 hover:text-slate-600'
                                    : isNext
                                      ? 'bg-brand-blue-600 text-white px-4 py-2 rounded-lg hover:bg-brand-blue-700'
                                      : 'text-brand-blue-600 hover:text-brand-blue-800'
                                }`}
                              >
                                {isComplete ? 'Review' : isNext ? 'Start' : 'Complete'}
                                <ArrowRight className="w-4 h-4" />
                              </Link>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Help Section */}
              <section className="mt-12 sm:mt-16">
                <div className="relative overflow-hidden rounded-2xl bg-white aspect-[4/3]">
                  <div className="absolute inset-0">
                    <Image
                      src="/images/pages/onboarding.webp"
                      alt={`Contact ${PLATFORM_DEFAULTS.orgName} support`}
                      fill
                      className="object-cover opacity-20"
                      sizes="100vw"
                    />
                  </div>
                  <div className="relative p-6 sm:p-10 text-center">
                    <h3 className="text-xl sm:text-2xl font-black text-slate-900 mb-2">
                      Need Help?
                    </h3>
                    <p className="text-slate-600 mb-6 max-w-lg mx-auto">
                      Our enrollment team is available Monday through Friday to help you complete
                      your onboarding.
                    </p>
                    <div className="flex flex-col sm:flex-row justify-center gap-3">
                      <Link
                        href="/contact"
                        className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-brand-blue-600 text-white rounded-xl hover:bg-brand-blue-700 font-semibold transition"
                      >
                        <Mail className="w-4 h-4" />
                        Contact Support
                      </Link>
                      <a
                        href={`tel:${PLATFORM_DEFAULTS.mainPhone.replace(/[^0-9]/g, "")}`}
                        className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-white/10 text-slate-900 rounded-xl hover:bg-white/20 font-semibold transition backdrop-blur-sm"
                      >
                        <Phone className="w-4 h-4" />
                        {PLATFORM_DEFAULTS.mainPhone}
                      </a>
                      <Link
                        href="/support/help"
                        className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-white/10 text-slate-900 rounded-xl hover:bg-white/20 font-semibold transition backdrop-blur-sm"
                      >
                        <HelpCircle className="w-4 h-4" />
                        Help Center
                      </Link>
                    </div>
                  </div>
                </div>
              </section>
            </>
          ) /* end: !noApplication && !applicationPending */
        }
      </div>
    </div>
  );
}
