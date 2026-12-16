/**
 * Partner directory backed by public.partners (shell audit M3, 2026-12-12).
 * Only active partner records staff maintain are listed; when none are
 * published the page says so instead of inventing organizations.
 */
import Link from 'next/link';
import { Building2, ExternalLink, Mail, Search } from 'lucide-react';
import { getPartnerListings } from '@/lib/marketing/public-content';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

const TYPE_LABELS: Record<string, string> = {
  government: 'Government',
  workforce: 'Workforce',
  employer: 'Employer',
  training: 'Training Partner',
  certification: 'Certification',
  community: 'Community',
};

export async function PartnerDirectory({
  basePath,
  query,
  type,
}: {
  basePath: string;
  query?: string;
  type?: string;
}) {
  const partners = await getPartnerListings();
  const types = [...new Set(partners.map((p) => p.partner_type).filter(Boolean))] as string[];
  const q = (query ?? '').trim().toLowerCase();
  const filtered = partners.filter((p) => {
    if (type && type !== 'all' && p.partner_type !== type) return false;
    if (!q) return true;
    return [p.name, p.description ?? '', p.contact_name ?? '']
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  return (
    <div className="min-h-screen bg-white">
      <div className="bg-brand-blue-700 text-white py-12">
        <div className="max-w-6xl mx-auto px-4 text-center">
          <Building2 className="w-12 h-12 mx-auto mb-4 opacity-80" />
          <h1 className="text-3xl font-bold mb-2">Partner Directory</h1>
          <p className="text-white">
            Workforce, training, certification, and employer partners in the {PLATFORM_DEFAULTS.orgName} network.
          </p>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 py-10">
        <form method="get" action={basePath} className="mb-8 flex flex-col gap-3 sm:flex-row">
          <label className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
            <input
              name="q"
              defaultValue={query ?? ''}
              placeholder="Search partners by name"
              aria-label="Search partners by name"
              className="w-full rounded-lg border border-slate-300 py-3 pl-11 pr-4"
            />
          </label>
          <select
            name="type"
            defaultValue={type ?? 'all'}
            aria-label="Partner type"
            className="rounded-lg border border-slate-300 px-4 py-3"
          >
            <option value="all">All partner types</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABELS[t] ?? t}
              </option>
            ))}
          </select>
          <button type="submit" className="rounded-lg bg-brand-blue-600 px-6 py-3 font-semibold text-white hover:bg-brand-blue-700">
            Search
          </button>
        </form>

        {partners.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-10 text-center">
            <h2 className="text-xl font-bold text-slate-900 mb-2">Partner listings are being updated</h2>
            <p className="text-slate-600 mb-6">
              We are verifying our partner directory before publishing it. To reach a partner or become one,
              contact our team and we will connect you directly.
            </p>
            <Link href="/contact" className="inline-flex rounded-lg bg-brand-blue-600 px-6 py-3 font-semibold text-white hover:bg-brand-blue-700">
              Contact our team
            </Link>
          </div>
        ) : filtered.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center text-slate-600">
            No partners match that search. Try a different name or partner type.
          </p>
        ) : (
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((partner) => (
              <article key={partner.id} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-wide text-brand-blue-600">
                  {TYPE_LABELS[partner.partner_type ?? ''] ?? partner.partner_type ?? 'Partner'}
                </p>
                <h2 className="mt-1 text-lg font-bold text-slate-900">{partner.name}</h2>
                {partner.description && <p className="mt-2 text-sm text-slate-600">{partner.description}</p>}
                <div className="mt-4 space-y-2 text-sm">
                  {partner.contact_name && <p className="text-slate-700">{partner.contact_name}</p>}
                  {partner.contact_email && (
                    <a href={`mailto:${partner.contact_email}`} className="flex items-center gap-2 text-brand-blue-600 hover:underline">
                      <Mail className="h-4 w-4" /> {partner.contact_email}
                    </a>
                  )}
                  {partner.website_url && (
                    <a
                      href={partner.website_url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-2 text-brand-blue-600 hover:underline"
                    >
                      <ExternalLink className="h-4 w-4" /> Visit website
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
