import { requireRole } from '@/lib/auth/require-role';
import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import Link from 'next/link';
import { DollarSign, Clock, Search, FileText, TrendingUp, Circle, AlertTriangle } from 'lucide-react';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';

export const dynamic = 'force-dynamic';
export const revalidate = 60;

export const metadata: Metadata = {
  title: 'WOTC Management | Admin',
  description: 'Manage Work Opportunity Tax Credit applications and certifications.',
};

export default async function WOTCAdminPage() {
  const auth = await requireRole(['admin', 'super_admin', 'staff', 'org_admin']);
  const supabase = await getAuthorizedAdminDataClient(auth);

  // Fetch WOTC applications
  const { data: applications, error } = await supabase
    .from('wotc_applications')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw new Error('WOTC records could not load.');

  const allApps = applications || [];

  // Calculate stats from real data
  const totalCredits = allApps
    .filter((a) => a.status === 'approved' && a.tax_credit_amount)
    .reduce((sum, a) => sum + (parseFloat(a.tax_credit_amount) || 0), 0);

  const pendingCount = allApps.filter((a) => a.status === 'pending_review').length;
  const activeCount = allApps.filter((a) =>
    ['submitted', 'pending_review'].includes(a.status),
  ).length;
  const approvedThisMonth = allApps.filter((a) => {
    if (a.status !== 'approved') return false;
    const approvedDate = new Date(a.updated_at);
    const now = new Date();
    return (
      approvedDate.getMonth() === now.getMonth() && approvedDate.getFullYear() === now.getFullYear()
    );
  }).length;

  const stats = [
    {
      label: 'Total Credits',
      value: `$${totalCredits.toLocaleString()}`,
      icon: DollarSign,
      color: 'green',
      change: '',
    },
    { label: 'Active Applications', value: activeCount.toString(), icon: FileText, color: 'blue', change: '' },
    { label: 'Pending Review', value: pendingCount.toString(), icon: Clock, color: 'yellow', change: '' },
    {
      label: 'Approved This Month',
      value: approvedThisMonth.toString(),
      icon: Circle,
      color: 'blue',
      change: '',
    },
  ];
  return (
    <div className="min-h-screen bg-white p-8">
      {/* Hero Image */}
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs items={[{ label: 'Admin', href: '/' }, { label: 'Wotc' }]} />
      </div>
      <div className="max-w-7xl mx-auto">
        <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <h2 className="font-bold">Form 8850 is no longer in use</h2>
              <p className="mt-1 text-sm">
                The IRS marked Form 8850 obsolete on March 19, 2026 after the Work Opportunity Tax
                Credit expired for employees hired after December 31, 2025. Existing records remain
                available for historical administration, but this system will not generate an obsolete
                federal form or accept new 2026 applications.
              </p>
              <a href="https://www.irs.gov/forms-pubs/about-form-8850" target="_blank" rel="noreferrer"
                className="mt-2 inline-block text-sm font-bold underline">View current IRS status</a>
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">WOTC Management</h1>
            <p className="text-slate-700">
              Work Opportunity Tax Credit applications and certifications
            </p>
          </div>
        </div>

        <div className="grid md:grid-cols-4 gap-6 mb-8">
          {stats.map((stat, index) => (
            <div key={index} className="bg-white rounded-xl shadow-sm p-6">
              <div className="flex items-center justify-between mb-4">
                <stat.icon className={`w-8 h-8 text-${stat.color}-600`} />
              </div>
              <p className="text-2xl font-bold text-slate-900">{stat.value}</p>
              <p className="text-sm text-slate-700">{stat.label}</p>
            </div>
          ))}
        </div>

        <div className="bg-white rounded-xl shadow-sm">
          <div className="p-4 border-b flex items-center gap-4">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-700" />
              <input
                type="text"
                placeholder="Search applications..."
                className="w-full pl-10 pr-4 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-500 focus:border-transparent"
              />
            </div>
            <select className="px-4 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-500">
              <option>All Categories</option>
              <option>Veteran</option>
              <option>SNAP Recipient</option>
              <option>Ex-Felon</option>
              <option>Long-term Unemployed</option>
            </select>
            <select className="px-4 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-500">
              <option>All Status</option>
              <option>Pending</option>
              <option>Processing</option>
              <option>Certified</option>
              <option>Denied</option>
            </select>
          </div>

          {allApps.length === 0 ? (
            <div className="p-12 text-center">
              <FileText className="w-12 h-12 text-slate-700 mx-auto mb-4" />
              <h3 className="text-lg font-medium text-slate-900 mb-2">No WOTC Applications</h3>
              <p className="text-slate-700 mb-6">
                Get started by creating your first WOTC application.
              </p>
            </div>
          ) : (
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Employer
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Employee
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Target Groups
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Credit
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Status
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {allApps.map((app) => (
                  <tr key={app.id} className="hover:bg-slate-50">
                    <td className="px-6 py-4 font-medium text-slate-900">{app.employer_name}</td>
                    <td className="px-6 py-4 text-slate-700">
                      {app.employee_first_name} {app.employee_last_name}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-wrap gap-1">
                        {(app.target_groups || []).slice(0, 2).map((group: string, i: number) => (
                          <span
                            key={i}
                            className="px-2 py-1 bg-brand-blue-100 text-brand-blue-700 text-xs rounded-full"
                          >
                            {group}
                          </span>
                        ))}
                        {(app.target_groups || []).length > 2 && (
                          <span className="px-2 py-1 bg-slate-100 text-slate-700 text-xs rounded-full">
                            +{app.target_groups.length - 2}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4 font-semibold text-brand-green-600">
                      {app.tax_credit_amount
                        ? `$${parseFloat(app.tax_credit_amount).toLocaleString()}`
                        : '--'}
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-sm font-medium ${
                          app.status === 'approved'
                            ? 'bg-brand-green-100 text-brand-green-700'
                            : app.status === 'pending_review'
                              ? 'bg-yellow-100 text-yellow-700'
                              : app.status === 'submitted'
                                ? 'bg-brand-blue-100 text-brand-blue-700'
                                : app.status === 'denied'
                                  ? 'bg-brand-red-100 text-brand-red-700'
                                  : 'bg-slate-100 text-slate-900'
                        }`}
                      >
                        {app.status === 'approved' && (
                          <span className="text-slate-400 flex-shrink-0">•</span>
                        )}
                        {app.status === 'pending_review' && <Clock className="w-4 h-4" />}
                        {app.status === 'submitted' && <TrendingUp className="w-4 h-4" />}
                        {app.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-wrap gap-2">
                        <Link href={`/wotc/${app.id}`} className="px-4 py-2 bg-brand-blue-600 text-white text-sm rounded-lg hover:bg-brand-blue-700 transition">View</Link>
                        {app.start_date && new Date(`${app.start_date}T00:00:00Z`).getUTCFullYear() <= 2025 && (
                          <form action={`/api/admin/wotc/${app.id}/packet`} method="post">
                            <button className="px-4 py-2 border border-amber-700 text-amber-900 text-sm font-semibold rounded-lg hover:bg-amber-50">Download historical packet</button>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}