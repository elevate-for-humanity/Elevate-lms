import { EMT_INQUIRY_HREF, isEmtInquiryOnly } from '@/lib/programs/emt-inquiry-only';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { resolveSlug } from '@/lib/program-registry';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Apply for Career Training | Elevate for Humanity',
  description:
    'Complete your Elevate career-training application with PARIS by text or voice, in English or Spanish, while your progress is saved.',
  alternates: {
    canonical: 'https://www.elevateforhumanity.org/apply/student',
  },
};

/**
 * Canonical student admissions entry.
 *
 * PARIS is the guided application surface. The conventional multi-step form is
 * retained at /apply/student/form as an accessibility/recovery fallback, but
 * both paths submit through the same /api/applications authority.
 * Production acceptance trigger: 2026-08-22 closeout verification.
 */
export default async function StudentApplicationPage({
  searchParams,
}: {
  searchParams: Promise<{
    program?: string;
    intent?: string;
    payment?: string;
    funding?: string;
    session_id?: string;
    billing_invoice_id?: string;
  }>;
}) {
  const params = await searchParams;
  const program = resolveSlug(params?.program || '') || '';
  if (isEmtInquiryOnly(params?.program) || isEmtInquiryOnly(program)) redirect(EMT_INQUIRY_HREF);
  // Preserve the validated payment choice and verified funding selection across PARIS.
  const query = new URLSearchParams();
  if (program) query.set('program', program);
  // Preserve both validated intents: dropping 'inquiry' here made the
  // chooser's canonical /apply/student?intent=inquiry land on a bare
  // /apply/student/interview, losing the intake stage in the URL (the
  // interview page and standard-form links key off intent).
  if (params?.intent === 'enrollment' || params?.intent === 'inquiry') {
    query.set('intent', params.intent);
  }
  // Preserve every validated payment choice: dropping 'plan'/'bnpl' here
  // silently lost an applicant's payment preference across this redirect,
  // so the standard-form links came out missing payment=plan / bnpl.
  if (params?.payment === 'full' || params?.payment === 'plan' || params?.payment === 'bnpl') {
    query.set('payment', params.payment);
  }
  if (['self_pay', 'workone', 'wioa', 'grant', 'employer'].includes(params?.funding || '')) {
    query.set('funding', params.funding as string);
  }
  if (params?.billing_invoice_id) query.set('billing_invoice_id', params.billing_invoice_id);
  // HVAC uses the standard application independently of PARIS.
  // Other programs retain the existing guided interview behavior.
  const destination = params?.intent === 'enrollment' || program === 'hvac-technician' ? '/apply/student/form' : '/apply/student/interview';
  redirect(`${destination}${query.toString() ? `?${query.toString()}` : ''}`);
}
