import { requireRole } from '@/lib/auth/require-role';
import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { hasAnyRole } from '@/lib/rbac/role-matrix';
import {
  loadAdminProgramCatalog,
  catalogGroups,
  catalogTrainingHours,
  catalogLastUpdated,
} from '@/lib/admin/program-catalog';
import Link from 'next/link';
import { FileText, Download, Eye, Calendar, Building2, Clock, GraduationCap } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Program Catalog Generator | Admin | Elevate',
  description: 'Generate program catalogs for state submission and compliance.',
};

export const dynamic = 'force-dynamic';

export default async function ProgramCatalogPage() {
  const auth = await requireRole(['admin', 'staff']);
  const supabase = hasAnyRole(auth.effectiveRoles, ['admin', 'super_admin'], {
    adminOverride: false,
  })
    ? await requireAdminClient()
    : await createClient();
  let allPrograms;
  try {
    allPrograms = await loadAdminProgramCatalog(supabase);
  } catch {
    return (
      <main className="p-8">
        <h1>Program catalog unavailable</h1>
        <p role="alert">
          Published program records could not be loaded. Missing data is not an empty catalog.
        </p>
        <Link href="/programs/catalog">Retry</Link>
      </main>
    );
  }
  const categories = catalogGroups(allPrograms);
  const totalPrograms = allPrograms.length;
  const recordedHours = allPrograms
    .map(catalogTrainingHours)
    .filter((hours): hours is number => hours !== null);
  const totalClockHours = recordedHours.reduce((sum, hours) => sum + hours, 0);
  const lastUpdated = catalogLastUpdated(allPrograms);

  return (
    <div className="min-h-screen bg-white">
      {/* Hero Image */}
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs items={[{ label: 'Admin', href: '/dashboard' }, { label: 'Catalog' }]} />
      </div>
      <div className="max-w-7xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <div className="flex items-center gap-2 text-sm text-slate-700 mb-2">
              <Link href="/dashboard" className="hover:text-slate-900">
                Admin
              </Link>
              <span>/</span>
              <Link href="/programs" className="hover:text-slate-900">
                Programs
              </Link>
              <span>/</span>
              <span className="text-slate-900">Catalog Generator</span>
            </div>
            <h1 className="text-3xl font-bold text-slate-900">Program Catalog Generator</h1>
            <p className="text-slate-700 mt-1">
              Review published program records. Drafts, archived and QA programs are excluded;
              publication alone does not establish state approval.
            </p>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8">
          <div className="bg-white rounded-xl shadow-sm border p-6">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-brand-blue-100 rounded-lg flex items-center justify-center">
                <GraduationCap className="w-6 h-6 text-brand-blue-600" />
              </div>
              <div>
                <p className="text-sm text-slate-700">Published Programs</p>
                <p className="text-2xl font-bold text-slate-900">{totalPrograms}</p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl shadow-sm border p-6">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-brand-green-100 rounded-lg flex items-center justify-center">
                <Clock className="w-6 h-6 text-brand-green-600" />
              </div>
              <div>
                <p className="text-sm text-slate-700">Recorded Training Hours</p>
                <p className="text-2xl font-bold text-slate-900">
                  {recordedHours.length ? totalClockHours.toLocaleString() : 'Not recorded'}
                </p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl shadow-sm border p-6">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-brand-blue-100 rounded-lg flex items-center justify-center">
                <Building2 className="w-6 h-6 text-brand-blue-600" />
              </div>
              <div>
                <p className="text-sm text-slate-700">Categories</p>
                <p className="text-2xl font-bold text-slate-900">{categories.length}</p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl shadow-sm border p-6">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-brand-orange-100 rounded-lg flex items-center justify-center">
                <Calendar className="w-6 h-6 text-brand-orange-600" />
              </div>
              <div>
                <p className="text-sm text-slate-700">Last Updated</p>
                <p className="text-lg font-bold text-slate-900">
                  {lastUpdated
                    ? new Date(lastUpdated).toLocaleDateString('en-US', {
                        timeZone: 'America/New_York',
                      })
                    : 'Not recorded'}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Catalog Options */}
        <div className="grid md:grid-cols-2 gap-6 mb-8">
          {/* Full Catalog */}
          <div className="bg-white rounded-xl shadow-sm border p-6">
            <div className="flex items-start gap-4">
              <div className="w-14 h-14 bg-brand-blue-100 rounded-xl flex items-center justify-center flex-shrink-0">
                <FileText className="w-7 h-7 text-brand-blue-600" />
              </div>
              <div className="flex-1">
                <h3 className="text-lg font-semibold text-slate-900">Full Program Catalog</h3>
                <p className="text-sm text-slate-700 mt-1 mb-4">
                  Published program descriptions and recorded training hours and credentials. Review
                  requirements and approval evidence before any external submission.
                </p>
                <div className="flex items-center gap-3">
                  <Link
                    href="/api/admin/catalog/full?format=pdf"
                    className="inline-flex items-center gap-2 px-4 py-2 bg-brand-blue-600 text-white rounded-lg hover:bg-brand-blue-700 text-sm font-medium"
                  >
                    <Download className="w-4 h-4" />
                    Download PDF
                  </Link>
                  <Link
                    href="/api/admin/catalog/full?format=html"
                    className="inline-flex items-center gap-2 px-4 py-2 border border-slate-300 text-slate-900 rounded-lg hover:bg-slate-50 text-sm font-medium"
                  >
                    <Eye className="w-4 h-4" />
                    Preview
                  </Link>
                </div>
              </div>
            </div>
          </div>

          {/* Summary Catalog */}
          <div className="bg-white rounded-xl shadow-sm border p-6">
            <div className="flex items-start gap-4">
              <div className="w-14 h-14 bg-brand-green-100 rounded-xl flex items-center justify-center flex-shrink-0">
                <FileText className="w-7 h-7 text-brand-green-600" />
              </div>
              <div className="flex-1">
                <h3 className="text-lg font-semibold text-slate-900">Summary Catalog</h3>
                <p className="text-sm text-slate-700 mt-1 mb-4">
                  Condensed version with program names, clock hours, and credentials only. Ideal for
                  quick reference and marketing materials.
                </p>
                <div className="flex items-center gap-3">
                  <Link
                    href="/api/admin/catalog/summary?format=pdf"
                    className="inline-flex items-center gap-2 px-4 py-2 bg-brand-green-600 text-white rounded-lg hover:bg-brand-green-700 text-sm font-medium"
                  >
                    <Download className="w-4 h-4" />
                    Download PDF
                  </Link>
                  <Link
                    href="/api/admin/catalog/summary?format=html"
                    className="inline-flex items-center gap-2 px-4 py-2 border border-slate-300 text-slate-900 rounded-lg hover:bg-slate-50 text-sm font-medium"
                  >
                    <Eye className="w-4 h-4" />
                    Preview / Print
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Programs by Category */}
        <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
          <div className="px-6 py-4 border-b">
            <h2 className="text-lg font-semibold text-slate-900">Programs by Category</h2>
          </div>

          <p className="px-6 py-3 text-sm text-slate-600">
            Training hours are shown only when recorded in the catalog training-hours field.{' '}
            {allPrograms.length - recordedHours.length} published programs have no recorded value.
          </p>
          <div className="divide-y">
            {categories.map(([category, programs]) => (
              <section key={category} className="p-6">
                <h3 className="mb-4 text-md font-semibold capitalize">
                  {category} ({programs.length} programs)
                </h3>
                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {programs.map((program) => (
                    <div key={program.id} className="bg-slate-50 rounded-lg p-4">
                      <Link
                        href={`/programs/${program.slug}/manage`}
                        className="font-medium text-blue-800 text-sm"
                      >
                        {program.title || program.name || 'Untitled program'}
                      </Link>
                      <div className="mt-2 text-xs text-slate-700">
                        <span>
                          {program.duration_weeks !== null && program.duration_weeks !== undefined
                            ? `${program.duration_weeks} weeks`
                            : 'Duration not recorded'}
                        </span>
                        <span className="ml-3">
                          {catalogTrainingHours(program) !== null
                            ? `${catalogTrainingHours(program)} hrs`
                            : 'Hours not recorded'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
            {allPrograms.length === 0 && <p className="p-6">No published programs are recorded.</p>}
          </div>
        </div>

        {/* Export Options */}
        <div className="mt-8 bg-brand-blue-50 rounded-xl p-6">
          <h3 className="font-semibold text-slate-900 mb-4">Export Options</h3>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/api/admin/catalog/export?format=csv"
              className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 text-slate-900 rounded-lg hover:bg-slate-50 text-sm font-medium"
            >
              <Download className="w-4 h-4" />
              Export as CSV
            </Link>
            <Link
              href="/api/admin/catalog/export?format=xlsx"
              className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 text-slate-900 rounded-lg hover:bg-slate-50 text-sm font-medium"
            >
              <Download className="w-4 h-4" />
              Export as Excel
            </Link>
            <Link
              href="/api/admin/catalog/export?format=json"
              className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 text-slate-900 rounded-lg hover:bg-slate-50 text-sm font-medium"
            >
              <Download className="w-4 h-4" />
              Export as JSON
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
