import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/require-role';

export const dynamic = 'force-dynamic';

// Canonical employer apprenticeship surface is /employer/apprenticeships
// (live partnership data). This legacy static page duplicated it with a
// second door; it now redirects, matching /employer/postings -> /employer/jobs.
export default async function EmployerApprenticesPage() {
  await requireRole(['employer', 'sponsor', 'admin', 'super_admin']);
  redirect('/employer/apprenticeships');
}
