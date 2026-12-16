import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  alternates: { canonical: 'https://admin.elevateforhumanity.org/migrations' },
  title: 'Data Migrations | Elevate For Humanity',
  description: 'Manage data migrations and imports.',
};

export default async function MigrationsPage() {
  await requireRole(['admin']);
  const supabase = await requireAdminClient();
  const [efh, audit] = await Promise.all([
    supabase.from('efh_migrations').select('id, filename, executed_at').order('executed_at', { ascending: false }).limit(50),
    supabase.from('migration_audit').select('id, filename, applied_at').order('applied_at', { ascending: false }).limit(50),
  ]);
  const history = [
    ...(efh.data ?? []).map((m) => ({ filename: m.filename, at: m.executed_at })),
    ...(audit.data ?? []).map((m) => ({ filename: m.filename, at: m.applied_at })),
  ].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? ''))).slice(0, 50);
  const historyUnavailable = Boolean(efh.error && audit.error);

  return (
    <div className="min-h-screen bg-white">
      {/* Hero Image */}
      <div className="max-w-4xl mx-auto px-4 py-8">
        <div className="mb-8">
          <nav className="text-sm mb-4">
            <ol className="flex items-center space-x-2 text-slate-700">
              <li>
                <Link href="/" className="hover:text-primary">
                  Admin
                </Link>
              </li>
              <li>/</li>
              <li className="text-slate-900 font-medium">Migrations</li>
            </ol>
          </nav>
          <h1 className="text-3xl font-bold text-slate-900">Data Migrations</h1>
          <p className="text-slate-700 mt-2">Import and migrate data from external systems</p>
        </div>
        <div className="space-y-6">
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h2 className="text-lg font-semibold mb-4">Import Data</h2>
            <div className="border-2 border-dashed border-slate-300 rounded-lg p-8 text-center">
              <svg
                className="w-12 h-12 text-slate-700 mx-auto mb-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
                />
              </svg>
              <p className="text-slate-700 mb-2">Bulk-import students, courses, enrollments, or employers from CSV in Data Import. Database schema migrations are applied through the deployment pipeline, not uploaded here.</p>
              <Link href="/data-import" className="mt-2 inline-block bg-brand-blue-600 text-white px-4 py-2 rounded-lg hover:bg-brand-blue-700">
                Open Data Import
              </Link>
            </div>
          </div>
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h2 className="text-lg font-semibold mb-4">Migration History</h2>
            {historyUnavailable ? (
              <p className="text-slate-700 text-center py-4">Migration ledger could not be loaded.</p>
            ) : history.length === 0 ? (
              <p className="text-slate-700 text-center py-4">No migrations recorded in the ledger yet</p>
            ) : (
              <ul className="divide-y text-sm">
                {history.map((m, i) => (
                  <li key={`${m.filename}-${i}`} className="flex items-center justify-between py-2">
                    <span className="font-mono">{m.filename}</span>
                    <span className="text-slate-500">{m.at ? new Date(m.at).toLocaleString() : ''}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
