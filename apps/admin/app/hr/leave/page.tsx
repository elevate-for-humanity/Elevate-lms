import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';
import { readHoursPages } from '@/lib/apprenticeship/admin-hours';
import { summarizeRecordedLeave, type LeaveRecord } from '@/lib/hr/recorded-metrics';
import Link from 'next/link';
import ShellActionButton from '@/components/admin/ShellActionButton';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  alternates: { canonical: 'https://admin.elevateforhumanity.org/hr/leave' },
  title: 'Leave Management | Elevate For Humanity',
  description: 'Manage employee leave requests and balances.',
};

export default async function LeavePage() {
  const auth = await requireRole(['admin']);
  const supabase = await getAuthorizedAdminDataClient(auth);
  const leaveRows = await readHoursPages<LeaveRecord>((from, to) => supabase
    .from('leave_requests')
    .select('id,employee_id,leave_type,start_date,end_date,status,reviewed_at')
    .order('created_at', { ascending: false }).order('id').range(from, to));
  const { pending: requests, approvedThisMonth, onLeaveToday } = summarizeRecordedLeave(leaveRows);
  const employeeIds = [...new Set(requests.map(row => row.employee_id))];
  const { data: employees, error } = employeeIds.length
    ? await supabase.from('employees').select('id,first_name,last_name').in('id', employeeIds)
    : { data: [], error: null };
  if (error) throw new Error('Leave request employee identities could not load.');
  const employeeNames = new Map((employees ?? []).map(row => [row.id, [row.first_name, row.last_name].filter(Boolean).join(' ')]));

  return (
    <div className="min-h-screen bg-white">
      {/* Hero Image */}
      <div className="max-w-7xl mx-auto px-4 py-8">
        <div className="mb-8">
          <nav className="text-sm mb-4">
            <ol className="flex items-center space-x-2 text-slate-700">
              <li>
                <Link href="/" className="hover:text-primary">
                  Admin
                </Link>
              </li>
              <li>/</li>
              <li>
                <Link href="/hr" className="hover:text-primary">
                  HR
                </Link>
              </li>
              <li>/</li>
              <li className="text-slate-900 font-medium">Leave</li>
            </ol>
          </nav>
          <h1 className="text-3xl font-bold text-slate-900">Leave Management</h1>
          <p className="text-slate-700 mt-2">Review and approve leave requests</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h3 className="text-sm font-medium text-slate-700">Pending Requests</h3>
            <p className="text-3xl font-bold text-yellow-600 mt-2">{requests?.length || 0}</p>
          </div>
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h3 className="text-sm font-medium text-slate-700">Approved This Month</h3>
            <p className="text-3xl font-bold text-brand-green-600 mt-2">{approvedThisMonth}</p>
          </div>
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h3 className="text-sm font-medium text-slate-700">Employees on Leave Today</h3>
            <p className="text-3xl font-bold text-brand-blue-600 mt-2">{onLeaveToday}</p>
          </div>
        </div>
        <div className="bg-white rounded-lg shadow-sm border">
          <div className="p-4 border-b">
            <h2 className="font-semibold">Pending Requests</h2>
          </div>
          <div className="divide-y">
            {requests && requests.length > 0 ? (
              requests.map((req: any) => (
                <div
                  key={req.id}
                  className="p-4 flex items-center justify-between hover:bg-slate-50"
                >
                  <div>
                    <p className="font-medium">{employeeNames.get(req.employee_id) || 'Name not recorded'}</p>
                    <p className="text-sm text-slate-700">
                      {req.leave_type} • {req.start_date} to {req.end_date}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <ShellActionButton action="leave-decide" payload={{ id: req.id, decision: 'approved' }} confirmText="Approve this leave request?" className="px-3 py-1 bg-green-600 text-white rounded text-sm hover:bg-green-700">
                      Approve
                    </ShellActionButton>
                    <ShellActionButton action="leave-decide" payload={{ id: req.id, decision: 'denied' }} confirmText="Deny this leave request?" className="px-3 py-1 bg-slate-100 text-slate-700 rounded text-sm hover:bg-slate-200">
                      Deny
                    </ShellActionButton>
                  </div>
                </div>
              ))
            ) : (
              <div className="p-8 text-center text-slate-700">No pending requests</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
