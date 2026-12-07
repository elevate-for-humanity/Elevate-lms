import { requireAdminClient } from '@/lib/supabase/admin';
import { OpenWorkforcePortalButton } from './OpenWorkforcePortalButton';

type PartnerRow = {
  id: string;
  name: string;
  contact_name: string | null;
  contact_email: string | null;
  is_active: boolean | null;
};

// The Portal Switcher had no workforce-partner entry at all — there was no
// partner record to select and the Workforce portal rendered only as the
// signed-in admin (Dec 7, 2026 sweep). This launcher mirrors
// EmployerPortalLauncher: one opener per workforce partner record, scoped
// to that partner's referrals.
export async function WorkforcePortalLauncher() {
  const db = await requireAdminClient();
  const { data, error } = await db
    .from('workforce_partners')
    .select('id, name, contact_name, contact_email, is_active')
    .order('name', { ascending: true });

  if (error) {
    return (
      <section className="mb-8 rounded-3xl border border-rose-200 bg-rose-50 p-6 text-rose-950">
        <h2 className="text-xl font-black">Workforce partner portals</h2>
        <p className="mt-2 text-sm font-medium">
          The workforce partner directory could not be loaded. No portal access was changed.
        </p>
      </section>
    );
  }

  const partners = (data ?? []) as PartnerRow[];
  return (
    <section className="mb-8 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-xl font-black text-slate-950">Workforce partner portals</h2>
      <p className="mt-2 text-sm font-medium text-slate-600">
        Open the Workforce portal scoped to one partner — the partner sees only the participants
        named by their referrals, plus those participants&apos; funding and documents.
      </p>
      {partners.length ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {partners.map((partner) => (
            <article
              key={partner.id}
              className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-slate-50 p-4"
            >
              <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
                <h3 className="min-w-0 break-words text-lg font-black leading-tight text-slate-950">
                  {partner.name}
                </h3>
                <span
                  className={`w-fit max-w-full rounded-full px-2.5 py-1 text-xs font-black ${partner.is_active === false ? 'bg-slate-200 text-slate-700' : 'bg-emerald-100 text-emerald-900'}`}
                >
                  {partner.is_active === false ? 'Inactive' : 'Active'}
                </span>
              </div>
              {partner.contact_name || partner.contact_email ? (
                <p className="mt-2 text-sm font-medium text-slate-600">
                  {[partner.contact_name, partner.contact_email].filter(Boolean).join(' · ')}
                </p>
              ) : null}
              <div className="mt-4">
                <OpenWorkforcePortalButton partnerId={partner.id} />
              </div>
            </article>
          ))}
        </div>
      ) : (
        <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm font-semibold text-slate-700">
          No workforce partner records exist yet. The WorkOne Indy partner is seeded by migration
          20261207140000; additional partners are added as records in workforce_partners.
        </p>
      )}
    </section>
  );
}
