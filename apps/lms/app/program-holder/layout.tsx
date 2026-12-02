import Link from 'next/link';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  canSignInstructorCurriculumLicense,
  getInstructorCurriculumLicenseStatus,
} from '@/lib/legal/instructorCurriculumLicense';
import { hasRecruitingAssignment } from '@/lib/program-holder/recruiting-access';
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
  const licenseDb = await requireAdminClient();
  const teaching =
    context.mode === 'holder' &&
    (await canSignInstructorCurriculumLicense(licenseDb, context.profile.id, context.profile.role));
  const license = teaching
    ? await getInstructorCurriculumLicenseStatus(licenseDb, context.profile.id)
    : null;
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
      paris={{ personName: context.profile.full_name || undefined, autoOpenOnDashboard: false }}
    >
      <div className="program-holder-portal min-w-0 overflow-x-clip">
        <nav aria-label="Partner onboarding" className="mx-auto max-w-6xl px-4 py-3">
          <Link
            href="/program-holder/orientation"
            className="inline-flex min-h-11 items-center rounded-xl border border-blue-200 bg-white px-4 font-bold text-blue-900"
          >
            Start here: PARIS onboarding, forms and signatures
          </Link>
        </nav>
        {license && !license.authorized && (
          <section
            role="alert"
            className="mx-auto mb-4 max-w-6xl rounded-xl border border-amber-400 bg-amber-50 p-4"
          >
            <h2 className="font-bold">Action required: sign your HVAC curriculum agreement</h2>
            <p className="mt-2">
              Your HVAC workbook requires a current signed curriculum agreement and active teaching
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
        {children}
      </div>
    </PlatformShell>
  );
}
