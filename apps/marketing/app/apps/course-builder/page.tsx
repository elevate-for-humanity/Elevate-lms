import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { siteUrls } from '@/lib/utils/site-urls';
import { customerCourseAccess, CustomerCourseAccessError } from '@/lib/course-builder/customer-access';
import CustomerCourseEditor from './CustomerCourseEditor';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your Course Builder', robots: { index: false, follow: false } };
export default async function CustomerCourseBuilderPage() {
  const client = await createClient();
  const verifiedSession = await getVerifiedUser(client);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect(`${siteUrls.app}/signup?redirect=${encodeURIComponent(`${siteUrls.site}/apps/course-builder`)}`);
  try { await customerCourseAccess(user.id); }
  catch (error) {
    if (!(error instanceof CustomerCourseAccessError)) throw error;
    return <main className="mx-auto max-w-3xl px-4 py-12"><h1 className="text-3xl font-bold">Your Course Builder</h1><p role="status" className="my-6">{error.message}</p><Link href="/store/course-builder" className="font-semibold text-blue-700 underline">View Course Builder plans and request access</Link></main>;
  }
  return <CustomerCourseEditor />;
}
