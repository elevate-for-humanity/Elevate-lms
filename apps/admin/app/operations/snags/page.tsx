import { Metadata } from 'next';
import { AlertTriangle, Clock } from 'lucide-react';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import {
  formatSnagAge,
  groupOpenSnagsByOwner,
  type ApplicationSnagOwner,
  type ApplicationSnagRow,
} from '@/lib/application-snags/snag-store';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Application Snags | Admin' };

const OWNER_LABEL: Record<ApplicationSnagOwner, string> = {
  staff: 'Waiting on staff',
  system: 'Waiting on the system',
  applicant: 'Waiting on the applicant',
};

const OWNER_HELP: Record<ApplicationSnagOwner, string> = {
  staff: 'These stalls need a staff action. Oldest and most severe first.',
  system: 'These divergences should not exist; the reconciler repairs what it can and records the rest here for follow-up.',
  applicant: 'The next step belongs to the applicant. Staff see these here once they have been open long enough to need a nudge.',
};

export default async function ApplicationSnagsPage() {
  await requireRole(['admin']);
  const db = await requireAdminClient();

  const { data, error } = await db
    .from('application_snags')
    .select('dedupe_key,role,subject_id,blocker,owner,next_step,severity,first_seen_at,last_seen_at,resolved_at,metadata')
    .is('resolved_at', null)
    .order('first_seen_at', { ascending: true })
    .limit(500);

  const rows = (Array.isArray(data) ? data : []) as ApplicationSnagRow[];
  const groups = error ? [] : groupOpenSnagsByOwner(rows);
  const openCount = groups.reduce((total, group) => total + group.snags.length, 0);

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white px-6 py-5">
        <Breadcrumbs items={[{ label: 'Admin', href: '/dashboard' }, { label: 'Operations Hub', href: '/operations' }, { label: 'Application Snags' }]} />
        <div className="mt-3">
          <h1 className="text-2xl font-black text-slate-950">Application Snags</h1>
          <p className="mt-1 text-sm text-slate-600">
            Every application or onboarding stall the convergence reconciler currently sees, grouped by who owns the next step.
            A snag leaves this list when a reconciler run no longer sees it.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-6">
        {error ? (
          <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-900">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span>
              Could not load application snags. Verify the application_snags migration (20261210070000) has been applied and the
              service-role client can read it. This does not mean there are no stalls.
            </span>
          </div>
        ) : openCount === 0 ? (
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="font-black text-slate-950">No open snags</h2>
            <p className="mt-1 text-sm text-slate-600">
              The last reconciler run saw no stalled applications, or it has not recorded any yet.
            </p>
          </section>
        ) : (
          <>
            <p className="text-sm font-bold text-slate-700">{openCount} open {openCount === 1 ? 'snag' : 'snags'}</p>
            {groups.map((group) => (
              <section key={group.owner} className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-100 px-5 py-4">
                  <h2 className="font-black text-slate-950">{OWNER_LABEL[group.owner]} ({group.snags.length})</h2>
                  <p className="mt-1 text-xs text-slate-500">{OWNER_HELP[group.owner]}</p>
                </div>
                <ul className="divide-y divide-slate-100">
                  {group.snags.map((snag) => (
                    <li key={snag.dedupe_key} className="px-5 py-4 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-black uppercase tracking-wide text-slate-700">{snag.role}</span>
                        <span className="rounded-md bg-amber-50 px-2 py-0.5 text-xs font-black uppercase tracking-wide text-amber-800">{snag.severity}</span>
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-500">
                          <Clock className="h-3.5 w-3.5" /> open {formatSnagAge(snag.ageHours)}
                        </span>
                        <span className="ml-auto font-mono text-xs text-slate-400">{snag.subject_id}</span>
                      </div>
                      <p className="mt-2 font-bold text-slate-900">{snag.blocker}</p>
                      <p className="mt-1 text-slate-700"><span className="font-bold">Next step:</span> {snag.next_step}</p>
                      <p className="mt-1 text-xs text-slate-400">
                        First seen {new Date(snag.first_seen_at).toLocaleString()} · last seen {new Date(snag.last_seen_at).toLocaleString()}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </main>
    </div>
  );
}
