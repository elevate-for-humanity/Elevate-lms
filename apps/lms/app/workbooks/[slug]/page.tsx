import { notFound, redirect } from 'next/navigation';
import { workbookLoginHref } from '@/lib/lms/workbook-lesson-links';
import type { PageSearchParams } from '@/lib/page-params';
import { HVAC_WORKBOOK_SLUG } from '@/lib/lms/hvac-workbook-contract';
import { HVAC_TEACHING_AGREEMENT, requireHvacTeachingAccess } from '@/lib/lms/hvac-teaching-presentation';
import { loadMyDigitalWorkbook } from '@/lib/lms/digital-workbooks';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolveTheoryClockApplies } from '@/lib/lms/theory-clock-scope';
import DigitalWorkbook from '@/components/lms/DigitalWorkbook';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'My Digital Workbook | Elevate for Humanity',
  robots: { index: false, follow: false, noarchive: true },
};

export default async function DigitalWorkbookPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: PageSearchParams;
}) {
  const { slug } = await params;
  const result = await loadMyDigitalWorkbook(slug);
  if (result.status === 'signed-out') redirect(await workbookLoginHref(slug, searchParams));
  if (result.status === 'not-found') {
    // An unsigned teacher cannot read the book. Offer the agreement only to
    // an authenticated, active assignee. All other unavailable books stay 404.
    if (slug === HVAC_WORKBOOK_SLUG) {
      const access = await requireHvacTeachingAccess({ offerSigning: true });
      if (access.status === 'agreement_required') redirect(HVAC_TEACHING_AGREEMENT);
    }
    notFound();
  }
  // Theory Timeclock scope for this learner and workbook, resolved
  // server-side (dashboard scoping fix, 2026-12-02).
  const courseIds = [
    ...new Set(result.sections.map((section) => section.course_id).filter(Boolean) as string[]),
  ];
  const adminDb = await requireAdminClient();
  const theoryClockApplies = await resolveTheoryClockApplies(
    adminDb,
    result.accountId,
    courseIds,
  );
  return (
    <DigitalWorkbook key={result.accountId} {...result} showTimeclock={theoryClockApplies} />
  );
}
