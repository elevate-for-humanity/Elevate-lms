'use client';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';

import React from 'react';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { DollarSign, TrendingUp, Users, Award, Download } from 'lucide-react';

type Incentive = {
  id: string;
  employer_name: string;
  student_name: string;
  program_type: 'WEX' | 'OJT';
  amount: number;
  status: 'pending' | 'approved' | 'paid' | 'denied';
  start_date: string;
  end_date: string;
  hours_completed: number;
  hours_required: number;
  created_at: string;
};

export default function IncentivesPage() {
  const [incentives, setIncentives] = useState<Incentive[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError,setLoadError]=useState('');
  const [filter, setFilter] = useState<'all' | 'WEX' | 'OJT'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  useEffect(() => {
    loadIncentives();
  }, []);

  const loadIncentives = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const response = await fetch('/api/admin/incentives');
      if (!response.ok) throw new Error('Connection unavailable');
      const data = await response.json();
      if (!Array.isArray(data.incentives)) throw new Error('Invalid response');
      setIncentives(data.incentives);
    } catch {
      setLoadError('Employer incentives could not be loaded. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const filteredIncentives = incentives.filter((inc) => {
    const typeMatch = filter === 'all' || inc.program_type === filter;
    const statusMatch = statusFilter === 'all' || inc.status === statusFilter;
    return typeMatch && statusMatch;
  });

  const stats = {
    total: incentives.length,
    wex: incentives.filter((i) => i.program_type === 'WEX').length,
    ojt: incentives.filter((i) => i.program_type === 'OJT').length,
    totalAmount: incentives.reduce((sum, i) => sum + i.amount, 0),
    pending: incentives.filter((i) => i.status === 'pending').length,
    approved: incentives.filter((i) => i.status === 'approved').length,
    paid: incentives.filter((i) => i.status === 'paid').length,
  };

  if (loadError) return (
    <div role="alert" className="p-6">
      <p>{loadError}</p>
      <button type="button" onClick={()=>void loadIncentives()}>Retry</button>
    </div>
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        {/* Hero Image */}
        <div className="max-w-7xl mx-auto px-4 py-4">
          <Breadcrumbs items={[{ label: 'Admin', href: '/' }, { label: 'Incentives' }]} />
        </div>
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand-blue-600" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white py-8">
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs items={[{ label: 'Admin', href: '/' }, { label: 'Incentives' }]} />
      </div>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-8">
          <Link
            href="/dashboard"
            className="text-brand-blue-600 hover:text-brand-blue-800 mb-4 inline-block"
          >
            ← Back to Dashboard
          </Link>
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-3 mb-2">
                <DollarSign className="w-8 h-8 text-brand-blue-600" />
                <h1 className="text-3xl font-bold text-black">Employer Incentives</h1>
              </div>
              <p className="text-black">Track WEX and OJT employer incentive programs</p>
            </div>
            <Link
              href="/incentives/create"
              className="bg-brand-blue-600 text-white px-4 py-2 rounded-lg hover:bg-brand-blue-700 font-medium"
            >
              + New Incentive
            </Link>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center gap-3 mb-2">
              <Award className="w-6 h-6 text-brand-blue-600" />
              <h3 className="text-sm font-medium text-black">Total Programs</h3>
            </div>
            <p className="text-3xl font-bold text-brand-blue-600">{stats.total}</p>
            <p className="text-xs text-black mt-1">
              {stats.wex} WEX • {stats.ojt} OJT
            </p>
          </div>

          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center gap-3 mb-2">
              <DollarSign className="w-6 h-6 text-brand-green-600" />
              <h3 className="text-sm font-medium text-black">Total Amount</h3>
            </div>
            <p className="text-3xl font-bold text-brand-green-600">
              ${stats.totalAmount.toLocaleString()}
            </p>
            <p className="text-xs text-black mt-1">Across all programs</p>
          </div>

          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center gap-3 mb-2">
              <TrendingUp className="w-6 h-6 text-brand-orange-600" />
              <h3 className="text-sm font-medium text-black">Pending</h3>
            </div>
            <p className="text-3xl font-bold text-brand-orange-600">{stats.pending}</p>
            <p className="text-xs text-black mt-1">Awaiting approval</p>
          </div>

          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center gap-3 mb-2">
              <Users className="w-6 h-6 text-brand-blue-600" />
              <h3 className="text-sm font-medium text-black">Paid Out</h3>
            </div>
            <p className="text-3xl font-bold text-brand-blue-600">{stats.paid}</p>
            <p className="text-xs text-black mt-1">Completed programs</p>
          </div>
        </div>

        {/* Filters */}
        <div className="bg-white rounded-lg shadow p-4 mb-6">
          <div className="flex flex-wrap gap-4">
            <div>
              <label className="block text-sm font-medium text-black mb-1">Program Type</label>
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value as any)}
                className="px-3 py-2 border border-slate-300 rounded-md"
              >
                <option value="all">All Types</option>
                <option value="WEX">WEX (Work Experience)</option>
                <option value="OJT">OJT (On-the-Job Training)</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-black mb-1">Status</label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-md"
              >
                <option value="all">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="paid">Paid</option>
                <option value="denied">Denied</option>
              </select>
            </div>
            <div className="ml-auto flex items-end">
              <button
                type="button"
                onClick={() => {
                  const header = 'id,employer_name,student_name,program_type,amount,status,start_date,end_date,hours_completed,hours_required';
                  const rows = filteredIncentives.map((i) => [i.id, i.employer_name, i.student_name, i.program_type, i.amount, i.status, i.start_date, i.end_date, i.hours_completed, i.hours_required].map((v) => `"${String(v ?? '').replaceAll('"', '""')}"`).join(','));
                  const url = URL.createObjectURL(new Blob([[header, ...rows].join('\n')], { type: 'text/csv' }));
                  const a = document.createElement('a');
                  a.href = url; a.download = 'incentives.csv'; a.click();
                  URL.revokeObjectURL(url);
                }}
                className="flex items-center gap-2 px-4 py-2 bg-slate-100 text-black rounded-md hover:bg-slate-200"
              >
                <Download className="w-4 h-4" />
                Export CSV
              </button>
            </div>
          </div>
        </div>

        {/* Incentives List */}
        <div className="bg-white rounded-lg shadow overflow-hidden">
          {filteredIncentives.length === 0 ? (
            <div className="text-center py-12">
              <DollarSign className="w-16 h-16 text-slate-700 mx-auto mb-4" />
              <p className="text-black text-lg">No incentive programs found</p>
              <p className="text-black text-sm mt-2">
                Create a new incentive program to get started
              </p>
            </div>
          ) : (
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-black uppercase">
                    Employer
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-black uppercase">
                    Student
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-black uppercase">
                    Type
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-black uppercase">
                    Amount
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-black uppercase">
                    Progress
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-black uppercase">
                    Status
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-black uppercase">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-slate-200">
                {filteredIncentives.map((incentive) => (
                  <tr key={incentive.id} className="hover:bg-slate-50">
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="text-sm font-medium text-black">
                        {incentive.employer_name}
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="text-sm text-black">{incentive.student_name}</div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span
                        className={`px-2 py-2 text-xs rounded ${
                          incentive.program_type === 'WEX'
                            ? 'bg-brand-blue-100 text-brand-blue-800'
                            : 'bg-brand-blue-100 text-brand-blue-800'
                        }`}
                      >
                        {incentive.program_type}
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="text-sm font-medium text-black">
                        ${incentive.amount.toLocaleString()}
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="text-sm text-black">
                        {incentive.hours_completed} / {incentive.hours_required} hrs
                      </div>
                      <div className="w-full bg-slate-200 rounded-full h-2 mt-1">
                        <div
                          className="bg-brand-blue-600 h-2 rounded-full"
                          style={{
                            width: `${(incentive.hours_completed / incentive.hours_required) * 100}%`,
                          }}
                        />
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span
                        className={`px-2 py-2 text-xs rounded ${
                          incentive.status === 'paid'
                            ? 'bg-brand-green-100 text-brand-green-800'
                            : incentive.status === 'approved'
                              ? 'bg-brand-blue-100 text-brand-blue-800'
                              : incentive.status === 'pending'
                                ? 'bg-yellow-100 text-yellow-800'
                                : 'bg-brand-red-100 text-brand-red-800'
                        }`}
                      >
                        {incentive.status}
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <Link
                        href={`/incentives/${incentive.id}`}
                        className="text-brand-blue-600 hover:text-brand-blue-900"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Info Box */}
        <div className="mt-6 bg-brand-blue-50 border border-brand-blue-200 rounded-lg p-4">
          <h3 className="font-semibold text-brand-blue-900 mb-2">About WEX and OJT Programs</h3>
          <div className="text-sm text-brand-blue-800 space-y-2">
            <p>
              <strong>WEX (Work Experience):</strong> Provides wage subsidies to employers who hire
              and train eligible participants. Typically covers 50% of wages for a limited period.
            </p>
            <p>
              <strong>OJT (On-the-Job Training):</strong> Reimburses employers for the cost of
              training new employees. Usually covers up to 50% of wages during the training period.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
