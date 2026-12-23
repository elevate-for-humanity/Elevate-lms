import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/require-role';

export const dynamic = 'force-dynamic';

// Canonical employer posting list is /employer/jobs. This page rendered the
// same job_postings rows under a second door; it now redirects, matching
// /employer/postings -> /employer/jobs.
export default async function OpportunitiesPage() {
  await requireRole(['employer', 'admin']);
  redirect('/employer/jobs');
}
