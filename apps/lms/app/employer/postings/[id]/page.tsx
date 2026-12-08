import { resolveEmployerPortalReader } from '@/lib/employer/portal-reader';
import { requireRole } from '@/lib/auth/require-role';
import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ id: string }>;
};

export default async function EmployerPostingDetailPage({ params }: Props) {
  const { id } = await params;
  const supabase = await createClient();

  const { user, effectiveRoles } = await requireRole(['employer', 'sponsor', 'admin']);
  const { employer, reader, previewing } = await resolveEmployerPortalReader(supabase, user.id,
    effectiveRoles.some((role) => role === 'admin' || role === 'super_admin'));
  if (!employer) redirect('/employer/register');

  const { data: posting } = await reader
    .from('job_postings')
    .select('*')
    .eq('id', id)
    .eq('employer_id', employer.id)
    .maybeSingle();

  if (!posting) notFound();

  const { data: applications } = await reader
    .from('job_applications')
    .select('id, status, created_at:applied_at, applicant:profiles!job_applications_user_id_fkey(full_name, email)')
    .eq('job_posting_id', id)
    .order('applied_at', { ascending: false });

  const statusColors: Record<string, string> = {
    pending: 'bg-yellow-100 text-yellow-800',
    reviewed: 'bg-blue-100 text-blue-800',
    hired: 'bg-brand-green-100 text-brand-green-800',
    rejected: 'bg-red-100 text-red-800',
  };

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-4xl mx-auto px-6 py-10 space-y-6">
        <nav className="text-sm text-slate-700">
          <ol className="flex items-center gap-2">
            <li>
              <Link href="/employer/dashboard" className="hover:text-slate-900">
                Employer
              </Link>
            </li>
            <li>/</li>
            <li>
              <Link href="/employer/jobs" className="hover:text-slate-900">
                Jobs
              </Link>
            </li>
            <li>/</li>
            <li className="text-slate-900 font-medium">{(posting.title || posting.job_title)}</li>
          </ol>
        </nav>

        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-slate-900">{(posting.title || posting.job_title)}</h1>
            <p className="text-slate-700 mt-1">{posting.location ?? 'Location not specified'}</p>
          </div>
          {!previewing && <Link
            href={`/employer/postings/${id}/edit`}
            className="px-4 py-2 rounded-lg border text-sm font-semibold text-slate-900 hover:bg-slate-50 whitespace-nowrap"
          >
            Edit Job
          </Link>}
        </div>

        <div className="rounded-xl border p-6">
          <h2 className="text-lg font-semibold mb-3">Job Description</h2>
          <p className="text-slate-900 whitespace-pre-wrap">
            {(posting.description || posting.job_description) || 'No description provided.'}
          </p>
        </div>

        <div className="rounded-xl border p-6">
          <h2 className="text-lg font-semibold mb-4">
            Applications ({(applications ?? []).length})
          </h2>
          {(applications ?? []).length === 0 ? (
            <p className="text-slate-700 text-sm">No applications yet.</p>
          ) : (
            <div className="space-y-3">
              {(applications ?? []).map((app: any) => (
                <div
                  key={app.id}
                  className="flex items-center justify-between rounded-lg border p-4"
                >
                  <div>
                    <p className="font-medium text-slate-900">
                      {(app.applicant as any)?.full_name || 'Applicant'}
                    </p>
                    {(app.applicant as any)?.email && (
                      <p className="text-sm text-slate-700">{(app.applicant as any)?.email}</p>
                    )}
                    <p className="text-xs text-slate-700 mt-0.5">
                      {new Date(app.created_at).toLocaleDateString()}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-semibold px-2.5 py-1 rounded-full ${statusColors[app.status] ?? 'bg-slate-100 text-slate-700'}`}
                  >
                    {app.status ?? 'pending'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <Link
          href="/employer/jobs"
          className="inline-block px-5 py-2.5 rounded-lg border text-sm font-semibold text-slate-900 hover:bg-slate-50"
        >
          ← Back to Jobs
        </Link>
      </div>
    </div>
  );
}
