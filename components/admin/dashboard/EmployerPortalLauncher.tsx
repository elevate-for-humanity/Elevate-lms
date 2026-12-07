import { Building2, MapPin } from 'lucide-react';
import { requireAdminClient } from '@/lib/supabase/admin';
import { OpenEmployerPortalButton } from './OpenEmployerPortalButton';

type EmployerRow = {
  id: string;
  business_name: string | null;
  company_name: string | null;
  industry: string | null;
  city: string | null;
  state: string | null;
  approved: boolean | null;
};

// The Portal Switcher gave Host Shops a per-shop opener but employers
// nothing at all — and the Employer portal redirected admins away — so
// there was no way to enter an employer's portal (Dec 7, 2026 sweep).
// This launcher mirrors HostShopPortalLauncher: one opener per employer
// record, with its approval state shown honestly.
export async function EmployerPortalLauncher() {
  const db = await requireAdminClient();
  const { data, error } = await db
    .from('employers')
    .select('id, business_name, company_name, industry, city, state, approved')
    .order('business_name', { ascending: true });

  if (error) {
    return (
      <section className="mb-8 rounded-3xl border border-rose-200 bg-rose-50 p-6 text-rose-950">
        <h2 className="text-xl font-black">Employer portals</h2>
        <p className="mt-2 text-sm font-medium">
          The employer directory could not be loaded. No portal access was changed.
        </p>
      </section>
    );
  }

  const employers = (data ?? []) as EmployerRow[];
  const isTestEmployer = (employer: EmployerRow) =>
    /^\[qa\b|\btest\b/i.test(String(employer.business_name || employer.company_name || ''));
  const operational = employers.filter((employer) => !isTestEmployer(employer));
  const testEmployers = employers.filter(isTestEmployer);

  const renderEmployer = (employer: EmployerRow) => {
    const name = employer.business_name || employer.company_name || 'Unnamed employer';
    const location = [employer.city, employer.state].filter(Boolean).join(', ');
    return (
      <article
        key={employer.id}
        className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-slate-50 p-4"
      >
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
          <h3 className="min-w-0 break-words text-lg font-black leading-tight text-slate-950 [overflow-wrap:anywhere]">
            {name}
          </h3>
          <span
            className={`w-fit max-w-full rounded-full px-2.5 py-1 text-xs font-black ${employer.approved ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900'}`}
          >
            {employer.approved ? 'Approved' : 'Approval pending'}
          </span>
        </div>
        {employer.industry ? (
          <p className="mt-2 text-sm font-medium text-slate-600">{employer.industry}</p>
        ) : null}
        {location ? (
          <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-slate-600">
            <MapPin className="h-4 w-4 shrink-0" aria-hidden />
            {location}
          </p>
        ) : null}
        <div className="mt-4">
          <OpenEmployerPortalButton employerId={employer.id} />
        </div>
      </article>
    );
  };

  return (
    <section className="mb-8 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex items-center gap-3">
        <Building2 className="h-6 w-6 text-blue-700" aria-hidden />
        <h2 className="text-xl font-black text-slate-950">Employer portals</h2>
      </div>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
        Open an employer&apos;s portal exactly as the employer sees it. The selection is bound to
        this browser for one hour; employers that are still pending approval can be opened too, so
        their setup can be reviewed before approval.
      </p>
      {operational.length ? (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {operational.map(renderEmployer)}
        </div>
      ) : (
        <p className="mt-4 text-sm font-medium text-slate-600">No employer records are on file yet.</p>
      )}
      {testEmployers.length ? (
        <details className="mt-5">
          <summary className="min-h-11 cursor-pointer text-sm font-bold text-slate-700">
            Test employer records ({testEmployers.length})
          </summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {testEmployers.map(renderEmployer)}
          </div>
        </details>
      ) : null}
    </section>
  );
}
