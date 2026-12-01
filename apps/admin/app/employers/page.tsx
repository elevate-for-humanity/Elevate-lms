import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { hasAnyRole } from '@/lib/rbac/role-matrix';
import Link from 'next/link';
import {
  loadEmployerDirectory,
  isTestLabeledEmployer,
  employerDuplicateCandidates,
} from '@/lib/admin/employer-directory';
import { Building2, ChevronRight, ArrowRight, Plus, MapPin, Phone, Mail } from 'lucide-react';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Employers | Admin',
};

export default async function AdminEmployersPage({
  searchParams,
}: {
  searchParams: Promise<{ include_test?: string }>;
}) {
  const auth = await requireRole(['admin', 'staff']);
  const db = hasAnyRole(auth.effectiveRoles, ['admin', 'super_admin'], { adminOverride: false })
    ? await requireAdminClient()
    : await createClient();

  const includeTest = (await searchParams).include_test === '1';
  let allEmployers;
  try {
    allEmployers = await loadEmployerDirectory(db);
  } catch {
    return (
      <main className="p-8">
        <h1>Employers unavailable</h1>
        <p role="alert">Employer records could not be loaded. No records have been changed.</p>
        <Link href="/employers">Retry</Link>
      </main>
    );
  }
  const testCount = allEmployers.filter(isTestLabeledEmployer).length;
  const employers = includeTest
    ? allEmployers
    : allEmployers.filter((employer) => !isTestLabeledEmployer(employer));
  const duplicateIds = employerDuplicateCandidates(employers);
  const totalCount = employers.length;

  return (
    <div className="min-h-screen bg-white">
      <div className="bg-white border-b border-slate-200 px-6 py-5">
        <nav className="flex items-center gap-1.5 text-xs text-slate-500 mb-3">
          <Link href="/dashboard" className="hover:text-slate-700">
            Admin
          </Link>
          <ChevronRight className="w-3 h-3" />
          <span className="text-slate-900 font-medium">Employers</span>
        </nav>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Employers</h1>
            <p className="text-sm text-slate-500 mt-1">
              {totalCount} employer{totalCount !== 1 ? 's' : ''} on record
            </p>
          </div>
          <Link
            href="/employers/new"
            className="flex items-center gap-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold px-4 py-2.5 rounded-xl transition-colors"
          >
            <Plus className="w-4 h-4" /> Add Employer
          </Link>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <Link
          href={includeTest ? '/employers' : '/employers?include_test=1'}
          className="mb-4 block text-blue-700 underline"
        >
          {includeTest
            ? 'Hide test-labeled records'
            : `Include test-labeled records (${testCount})`}
        </Link>
        {duplicateIds.size > 0 && (
          <p role="status" className="mb-4 text-amber-800">
            {duplicateIds.size} records share a business name and contact email. Review the separate
            records before merging; no identity or onboarding status has been changed.
          </p>
        )}
        <Link
          href="/employers/applications"
          className="mb-6 inline-block rounded-lg bg-blue-800 px-5 py-3 font-bold text-white"
        >
          Review employer applications and directory drafts
        </Link>
        {employers.length === 0 ? (
          <div className="py-24 text-center">
            <Building2 className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-semibold text-slate-600">No employers yet</p>
            <p className="text-xs text-slate-400 mt-1">
              Add employer partners to track apprenticeships and job placements
            </p>
            <Link
              href="/employers/new"
              className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand-blue-600 hover:underline"
            >
              Add first employer <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {employers.map((e: any) => (
              <Link
                key={e.id}
                href={`/employers/${e.id}`}
                className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 hover:border-brand-blue-300 hover:shadow-md transition-all group"
              >
                <div className="flex items-start justify-between mb-3">
                  <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center flex-shrink-0">
                    <Building2 className="w-5 h-5 text-slate-500" />
                  </div>
                  {e.status && (
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${e.status === 'active' ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}
                    >
                      {e.status}
                    </span>
                  )}
                </div>
                <h3 className="font-semibold text-slate-900 group-hover:text-brand-blue-700 transition-colors">
                  {e.company_name || e.business_name || e.name || 'Unnamed employer'}
                </h3>
                {isTestLabeledEmployer(e) && (
                  <p className="text-xs text-amber-800">Test-labeled record</p>
                )}
                {duplicateIds.has(e.id) && (
                  <p className="text-xs text-amber-800">Possible duplicate · record {e.id}</p>
                )}
                {e.industry && <p className="text-xs text-slate-400 mt-0.5">{e.industry}</p>}
                <div className="mt-3 space-y-1">
                  {(e.city || e.state) && (
                    <p className="flex items-center gap-1.5 text-xs text-slate-500">
                      <MapPin className="w-3 h-3 flex-shrink-0" />
                      {[e.city, e.state].filter(Boolean).join(', ')}
                    </p>
                  )}
                  {(e.contact_phone || e.phone) && (
                    <p className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Phone className="w-3 h-3 flex-shrink-0" />
                      {e.contact_phone || e.phone}
                    </p>
                  )}
                  {(e.contact_email || e.email) && (
                    <p className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Mail className="w-3 h-3 flex-shrink-0" />
                      {e.contact_email || e.email}
                    </p>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
