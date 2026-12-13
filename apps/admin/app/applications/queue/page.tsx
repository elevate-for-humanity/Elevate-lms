import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/require-role';
import { APPLICATION_REVIEW_URL } from '@/lib/admin/application-filters';

// The legacy queue view has flat application rows, no priority or resolution
// fields and no nested applications relation. Use the same paged, QA-filtered
// review list as the staff dashboard instead of showing a false empty queue.
export default async function ReviewQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  await requireRole(['admin', 'super_admin', 'staff']);
  const { status } = await searchParams;
  if (!status || status === 'pending' || status === 'manual_review') {
    redirect(APPLICATION_REVIEW_URL);
  }
  redirect(`/applications?status=${encodeURIComponent(status)}`);
}
