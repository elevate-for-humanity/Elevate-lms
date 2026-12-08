import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { canSignInstructorCurriculumLicense, getInstructorLicenseRenewalTarget } from '@/lib/legal/instructorCurriculumLicense';
import { getApprovedInstructorCurriculumAgreement } from '@/lib/legal/instructorCurriculumAgreementPublication';
import { Metadata } from 'next';
import { isAssignedCourseInstructor } from '@/lib/lms/instructor-course-access';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';
import { siteUrls } from '@/lib/utils/site-urls';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { DocumentPage, DocumentSection, DocumentSignatureBlock } from '@/components/documents';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Proprietary Curriculum and Authorized Instructor License',
  robots: { index: false, follow: false },
};

export default async function InstructorCurriculumIpAgreementPage() {
  const adminDb = await requireAdminClient();
  const agreement = await getApprovedInstructorCurriculumAgreement(adminDb);
  if (!agreement) return (
    <main className="mx-auto max-w-3xl px-4 py-16">
      <h1 className="text-3xl font-bold">Instructor License Agreement</h1>
      <p className="mt-4" role="status">No approved agreement is available to sign. Your saved records are unchanged. Contact Elevate if you need help.</p>
    </main>
  );
  const db = await createClient();
  const verifiedSession = await getVerifiedUser(db);
  const user = verifiedSession.user;
  const { data: profile } = user ? await adminDb.from('profiles').select('role').eq('id', user.id).maybeSingle() : { data: null };
  const eligible = user && profile && await canSignInstructorCurriculumLicense(adminDb, user.id, profile.role);
  const renewalLicenseId = user && eligible
    ? await getInstructorLicenseRenewalTarget(adminDb, user.id, agreement.version) : null;
  const assignedHvac = user && eligible ? await isAssignedCourseInstructor(adminDb, user.id, HVAC_COURSE_ID) : false;
  return (
    <>
      <div className="max-w-4xl mx-auto px-4 py-4">
        <Breadcrumbs items={[{ label: 'Legal', href: '/legal' }, { label: 'Instructor License Agreement' }]} />
      </div>
      <DocumentPage
        documentType="Proprietary Curriculum and Authorized Instructor License"
        title="Proprietary Curriculum and Authorized Instructor License Agreement"
        subtitle={`${PLATFORM_DEFAULTS.orgName} Career & Technical Institute — Elevate HVAC/R Virtual Training Academy`}
        date={agreement.approvedAt}
        version={agreement.version}
      >
        <DocumentSection heading="Approved agreement" number={1}>
          <p className="whitespace-pre-wrap">{agreement.text}</p>
        </DocumentSection>
        {eligible ? (
        <DocumentSignatureBlock
          renewalLicenseId={renewalLicenseId}
          agreementType="instructor_curriculum_ip"
          agreementVersion={agreement.version}
          buttonLabel="Sign Instructor License Agreement"
          nextUrl={assignedHvac ? `${siteUrls.lms}/workbooks/hvac-epa608-guided-practice` : `${siteUrls.site}/onboarding/instructor`}
        />
        ) : <p role="status">Sign in to your assigned instructor account to sign this agreement.</p>}
      </DocumentPage>
    </>
  );
}
