import { getApprovedInstructorCurriculumAgreement } from '@/lib/legal/instructorCurriculumAgreementPublication';
import Link from 'next/link';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  canSignInstructorCurriculumLicense,
  getInstructorCurriculumLicenseStatus,
} from '@/lib/legal/instructorCurriculumLicense';
import { hasRecruitingAssignment } from '@/lib/program-holder/recruiting-access';
import onboardingMedia from '@/lib/program-holder/onboarding-media.json';
import type { Metadata } from 'next';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';

export const metadata: Metadata = {
  title: { default: 'Program Holder Portal', template: '%s | Elevate Program Holder' },
  description:
    'Manage approved programs, students, documents, training hours, and compliance actions.',
  manifest: '/manifest-program-holder.json',
  robots: { index: false, follow: false },
  appleWebApp: {
    capable: true,
    title: 'Elevate Program Holder',
    statusBarStyle: 'black-translucent',
  },
};

export const dynamic = 'force-dynamic';

export default async function ProgramHolderPortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const context = await requireProgramHolder({ allowPendingApproval: true });
  const assignment = context.holderId
    ? await context.db
        .from('program_holders')
        .select('features')
        .eq('id', context.holderId)
        .maybeSingle()
    : { data: null };
  let license: Awaited<ReturnType<typeof getInstructorCurriculumLicenseStatus>> | null = null;
  let licenseUnavailable = false;
  let signingAvailable = false;
  if (context.mode === 'holder') {
    try {
      const licenseDb = await requireAdminClient();
      if (await canSignInstructorCurriculumLicense(licenseDb, context.profile.id, context.profile.role)) {
        license = await getInstructorCurriculumLicenseStatus(licenseDb, context.profile.id);
        if (!license.authorized && ['unsigned', 'no_license', 'revoked'].includes(license.reason)) {
          signingAvailable = Boolean(await getApprovedInstructorCurriculumAgreement(licenseDb));
        }
      }
    } catch {
      // A notification lookup must not take down the partner workspace.
      licenseUnavailable = true;
    }
  }
  const needsAgreement = license && ['unsigned', 'no_license', 'revoked'].includes(license.reason);
  const needsSignature = needsAgreement && signingAvailable;
  const needsSupport = licenseUnavailable || (license && !license.authorized && !needsAgreement);
  // The "Start here" banner is an onboarding call to action, so it must read
  // the same truth as Compliance: the PARIS onboarding acknowledgement row in
  // program_holder_acknowledgements. Once that acknowledgement is recorded,
  // the banner stops presenting completed onboarding as outstanding on every
  // page. On lookup failure, keep showing it rather than hiding real work.
  // Compliance reads the full acknowledgement list and treats any matching
  // row as recorded, so this lookup must tolerate duplicate rows the same
  // way: order + limit(1) keeps maybeSingle from erroring (and hiding the
  // recorded state) when more than one row exists for the holder.
  let parisOnboardingOutstanding = true;
  if (context.holderId) {
    try {
      const { data: parisAck } = await context.db
        .from('program_holder_acknowledgements')
        .select('id')
        .eq('user_id', context.profile.id)
        .eq('document_type', onboardingMedia.version)
        .order('acknowledged_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      parisOnboardingOutstanding = !parisAck;
    } catch {
      parisOnboardingOutstanding = true;
    }
  }
  return (
    <PlatformShell
      recruitingEnabled={hasRecruitingAssignment(assignment.data?.features)}
      user={{
        id: context.profile.id,
        email: context.user.email || '',
        full_name: context.profile.full_name || undefined,
        avatar_url: context.profile.avatar_url || undefined,
      }}
      role={context.profile.role === 'site_coordinator' ? 'site_coordinator' : 'program_holder'}
      paris={{ subjectId: context.profile.id + ':' + (context.holderId ?? 'oversight'), personName: context.profile.full_name || undefined, autoOpenOnDashboard: false }}
    >
      <div className="program-holder-portal min-w-0 overflow-x-clip">
        {parisOnboardingOutstanding && (
          <nav aria-label="Partner onboarding" className="mx-auto max-w-6xl px-4 py-3">
            <Link
              href="/program-holder/orientation"
              className="inline-flex min-h-11 items-center rounded-xl border border-blue-200 bg-white px-4 font-bold text-blue-900"
            >
              Start here: PARIS onboarding, forms and signatures
            </Link>
          </nav>
        )}
        {needsSignature && (
          <section
            role="alert"
            className="mx-auto mb-4 max-w-6xl rounded-xl border border-amber-400 bg-amber-50 p-4"
          >
            <h2 className="font-bold">Action required: sign your curriculum agreement</h2>
            <p className="mt-2">
              Your assigned program workbook requires a current signed curriculum agreement and active teaching
              license. Review and sign the document from your own account.
            </p>
            <Link
              href="/program-holder/curriculum-license"
              className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-blue-800 px-4 font-bold text-white"
            >
              Review and sign curriculum agreement
            </Link>
          </section>
        )}
        {needsAgreement && !signingAvailable && (
          <p role="status" className="mx-auto mb-4 max-w-6xl rounded-xl border border-amber-300 bg-amber-50 p-4">
            No approved instructor agreement is available to sign. Your saved records are unchanged.
          </p>
        )}
        {needsSupport && <p role="status" className="mx-auto mb-4 max-w-6xl rounded-xl border border-amber-300 bg-amber-50 p-4">Curriculum access could not be confirmed. Your saved signatures are preserved. Reload to retry; contact Elevate if this continues.</p>}
        {children}
      </div>
    </PlatformShell>
  );
}
