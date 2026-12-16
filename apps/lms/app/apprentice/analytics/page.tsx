import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { requireRole } from '@/lib/auth/require-role';
import TrafficReports from '@/components/analytics/TrafficReports';
export const dynamic = 'force-dynamic';
export default async function ApprenticeTrafficPage() {
  const { user } = await requireRole(['apprentice', 'student', 'admin']);
  const db = await createClient();
  const { data, error } = await db
    .from('website_domains')
    .select('hostname')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .eq('points_to_edge', true);
  const hosts = [
    ...new Set(
      (data || [])
        .map((row) => row.hostname)
        .filter((host): host is string => typeof host === 'string' && /^[a-z0-9.-]+$/i.test(host)),
    ),
  ];
  return (
    <main className="mx-auto max-w-7xl space-y-6 p-6">
      <Link href="/apprentice">← Apprentice dashboard</Link>
      {error ? (
        <p role="status">Your website connections could not be loaded. Please try again.</p>
      ) : hosts.length ? (
        <TrafficReports hostnames={hosts} />
      ) : (
        <section className="max-w-3xl space-y-4">
          <h1 className="text-2xl font-bold">My Website Traffic</h1>
          <p>
            Your account has no active verified website domain connected yet. Connect a domain in
            the Website Builder, publish your site, and traffic reports will appear here for that
            verified domain.
          </p>
          <div className="flex flex-wrap gap-3">
            <a
              href="https://www.elevateforhumanity.org/apps/website-builder"
              className="inline-flex min-h-11 items-center rounded-xl bg-slate-950 px-5 py-3 font-bold text-white"
            >
              Open Website Builder
            </a>
            <Link
              href="/lms/support"
              className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-5 py-3 font-bold text-slate-900"
            >
              Get connection help
            </Link>
          </div>
        </section>
      )}
    </main>
  );
}
