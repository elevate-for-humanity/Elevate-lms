import { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Calendar, CheckCircle, Clock, Download, User, XCircle } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getAdminClient } from '@/lib/supabase/admin';
import { HoursReviewButtons } from '@/components/marketing/HoursReviewButtons';

export const metadata: Metadata = {
  title: 'Hours & Attendance',
  description: 'Review and approve apprentice work hours.',
};

export const dynamic = 'force-dynamic';

const STAFF_ROLES = ['admin', 'super_admin', 'staff', 'org_admin'];

// Shell audit M3 (2026-12-12): hardcoded demo apprentices/hours with dead
// Approve/Reject/Export buttons replaced with the real ojt_hours_log
// ledger, staff-gated, with working review actions and CSV export.
export default async function CaseManagerHoursPage() {
  const supabase = await createClient();
  const verified = await getVerifiedUser(supabase);
  if (!verified.user) redirect('/login?redirect=/case-manager/hours');

  const db = await getAdminClient();
  if (!db) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-slate-900">Hours are temporarily unavailable</h1>
        <p className="mt-2 text-slate-600">Please try again in a few minutes.</p>
      </main>
    );
  }

  const { data: profile } = await db.from('profiles').select('role').eq('id', verified.user.id).maybeSingle();
  if (!STAFF_ROLES.includes(profile?.role ?? '')) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-slate-900">Staff access required</h1>
        <p className="mt-2 text-slate-600">Apprentice hours review is available to Elevate staff and case managers.</p>
      </main>
    );
  }

  const { data: rows } = await db
    .from('ojt_hours_log')
    .select('id, student_id, work_date, check_in_time, check_out_time, total_hours, approved, review_status, created_at')
    .order('work_date', { ascending: false })
    .limit(200);
  const entries = rows ?? [];

  const studentIds = [...new Set(entries.map((r: any) => r.student_id).filter(Boolean))];
  const { data: profiles } = studentIds.length
    ? await db.from('profiles').select('id, full_name, email').in('id', studentIds)
    : { data: [] };
  const names = new Map((profiles ?? []).map((p: any) => [p.id, p.full_name || p.email || 'Student']));

  const statusOf = (r: any) => r.review_status ?? (r.approved ? 'approved' : 'pending');
  const pending = entries.filter((r: any) => statusOf(r) === 'pending');
  const sum = (list: any[]) => list.reduce((total, r) => total + (Number(r.total_hours) || 0), 0);
  const stats = [
    { label: 'Pending review', value: `${sum(pending).toFixed(1)}h`, detail: `${pending.length} entries` },
    { label: 'Approved (shown)', value: `${sum(entries.filter((r: any) => statusOf(r) === 'approved')).toFixed(1)}h`, detail: 'in the latest 200 entries' },
    { label: 'Rejected (shown)', value: `${sum(entries.filter((r: any) => statusOf(r) === 'rejected')).toFixed(1)}h`, detail: 'in the latest 200 entries' },
    { label: 'Open shifts', value: String(entries.filter((r: any) => !r.check_out_time).length), detail: 'clocked in, not yet out' },
  ];

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 mb-1">Hours &amp; Attendance</h1>
            <p className="text-slate-500">Review and approve apprentice work hours</p>
          </div>
          <a
            href="/api/case-manager/hours"
            className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-xl text-sm font-medium hover:bg-slate-100"
          >
            <Download className="w-4 h-4" /> Export CSV
          </a>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          {stats.map((stat) => (
            <div key={stat.label} className="bg-white rounded-xl p-5 border border-slate-100">
              <p className="text-sm text-slate-500">{stat.label}</p>
              <p className="text-2xl font-bold text-slate-900">{stat.value}</p>
              <p className="text-xs text-slate-400">{stat.detail}</p>
            </div>
          ))}
        </div>

        <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden">
          <div className="p-6 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900">Hours entries</h2>
            <span className="px-3 py-1 bg-amber-100 text-amber-700 text-sm font-medium rounded-full">
              {pending.length} Pending
            </span>
          </div>
          {entries.length === 0 ? (
            <p className="p-10 text-center text-slate-500">
              No apprentice hours have been logged yet. Entries appear here as students clock in and out.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {entries.map((entry: any) => {
                const status = statusOf(entry);
                return (
                  <div key={entry.id} className="p-4 hover:bg-slate-50 transition">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-12 bg-brand-blue-100 rounded-xl flex items-center justify-center">
                          <User className="w-6 h-6 text-brand-blue-600" />
                        </div>
                        <div>
                          <p className="font-semibold text-slate-900">{names.get(entry.student_id) ?? 'Student'}</p>
                          <p className="text-sm text-slate-500 flex items-center gap-2">
                            <Calendar className="w-3 h-3" />
                            {entry.work_date} • {entry.total_hours ?? '—'} hours
                            {!entry.check_out_time && (
                              <span className="inline-flex items-center gap-1 text-amber-600">
                                <Clock className="w-3 h-3" /> still clocked in
                              </span>
                            )}
                          </p>
                        </div>
                      </div>
                      {status === 'pending' ? (
                        <HoursReviewButtons entryId={entry.id} />
                      ) : status === 'approved' ? (
                        <span className="flex items-center gap-1 px-3 py-1 bg-green-100 text-green-700 rounded-full text-sm font-medium">
                          <CheckCircle className="w-4 h-4" /> Approved
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 px-3 py-1 bg-red-100 text-red-700 rounded-full text-sm font-medium">
                          <XCircle className="w-4 h-4" /> Rejected
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <p className="mt-4 text-sm text-slate-500">
          Showing the latest 200 entries. <Link href="/partners/host-shops" className="text-brand-blue-600 hover:underline">Host shops</Link>
        </p>
      </div>
    </div>
  );
}
