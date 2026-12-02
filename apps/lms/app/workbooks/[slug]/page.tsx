import { notFound, redirect } from 'next/navigation';
import { loadMyDigitalWorkbook, loadMyDigitalWorkbooks } from '@/lib/lms/digital-workbooks';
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
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const result = await loadMyDigitalWorkbook(slug);
  if (!result) {
    const { user } = await loadMyDigitalWorkbooks();
    if (!user) redirect(`/login?redirect=${encodeURIComponent(`/workbooks/${slug}`)}`);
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
