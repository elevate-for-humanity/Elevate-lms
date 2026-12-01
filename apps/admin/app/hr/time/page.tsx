import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';
import { readHoursPages } from '@/lib/apprenticeship/admin-hours';
import { hrWeekStart, summarizeEmployeeTime, type EmployeeTimeEntry } from '@/lib/hr/recorded-metrics';
import { getTimeclockWorkDate } from '@/lib/timeclock/work-date';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  alternates: { canonical: 'https://admin.elevateforhumanity.org/hr/time' },
  title: 'Time Tracking | Elevate For Humanity',
  description: 'Track employee hours and attendance.',
};

export default async function TimePage() {
  const auth = await requireRole(['admin']);
  const supabase = await getAuthorizedAdminDataClient(auth);
  const today = getTimeclockWorkDate();
  const weekStart = hrWeekStart(today);
  const [entries, pending] = await Promise.all([
    readHoursPages<EmployeeTimeEntry>((from, to) => supabase.from('time_entries')
      .select('id,employee_id,entry_date,clock_in,clock_out,total_hours,status')
      .gte('entry_date', weekStart).lte('entry_date', today)
      .order('entry_date', { ascending: false }).order('id').range(from, to)),
    supabase.from('time_off_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ]);
  if (pending.error) throw new Error('Pending time-off requests could not load.');
  const summary = summarizeEmployeeTime(entries);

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
              <li className="text-slate-900 font-medium">Time</li>
            </ol>
          </nav>
          <h1 className="text-3xl font-bold text-slate-900">Time Tracking</h1>
          <p className="text-slate-700 mt-2">Monitor employee hours and attendance</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h3 className="text-sm font-medium text-slate-700">Recorded Hours This Week</h3>
            <p className="text-3xl font-bold text-brand-blue-600 mt-2">{summary.hours.toLocaleString()}h</p>
          </div>
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h3 className="text-sm font-medium text-slate-700">Employees with Open Entries</h3>
            <p className="text-3xl font-bold text-brand-green-600 mt-2">{summary.clockedIn}</p>
          </div>
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h3 className="text-sm font-medium text-slate-700">Entries This Week</h3>
            <p className="text-3xl font-bold text-brand-orange-600 mt-2">{summary.entries}</p>
          </div>
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h3 className="text-sm font-medium text-slate-700">Pending Time Off</h3>
            <p className="text-3xl font-bold text-brand-red-600 mt-2">{pending.count ?? 0}</p>
          </div>
        </div>
        <div className="bg-white rounded-lg shadow-sm border p-6">
          <h2 className="text-lg font-semibold mb-4">Time Entries</h2>
          <p className="mb-4 text-sm text-slate-600">Monday through today, Indiana time. Recorded hours are not payroll approval; overtime and absence require schedule and policy evidence.</p>
          {entries.length ? <table className="w-full text-left text-sm"><thead><tr><th>Date</th><th>Employee record</th><th>Clock in</th><th>Clock out</th><th>Recorded hours</th><th>Status</th></tr></thead><tbody>{entries.map(entry => <tr key={entry.id}><td>{entry.entry_date}</td><td>{entry.employee_id}</td><td>{entry.clock_in || 'Not recorded'}</td><td>{entry.clock_out || 'Open'}</td><td>{entry.total_hours ?? 'Not recorded'}</td><td>{entry.status || 'Not recorded'}</td></tr>)}</tbody></table> : <p className="text-slate-700 text-center py-4">No recorded employee time entries for this week.</p>}
        </div>
      </div>
    </div>
  );
}
