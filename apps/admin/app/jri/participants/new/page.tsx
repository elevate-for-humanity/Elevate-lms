import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Add Job Ready Indy Participant | Elevate For Humanity',
};

export default async function NewJRIParticipantPage() {
  const auth = await requireRole(['admin']);
  const supabase = await getAuthorizedAdminDataClient(auth);

  const [studentsResult, programsResult] = await Promise.all([
    supabase.from('profiles').select('id, full_name, email').eq('role', 'student').order('full_name').limit(200),
    supabase.from('programs').select('id, title, slug').eq('is_active', true).order('title'),
  ]);

  if (studentsResult.error || programsResult.error) throw new Error('JRI participant form options could not load.');
  const students = studentsResult.data;
  const programs = programsResult.data;

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-2xl mx-auto px-4 py-8">
        <div className="mb-8">
          <Breadcrumbs
            items={[
              { label: 'Admin', href: '/' },
              { label: 'Job Ready Indy', href: '/jri' },
              { label: 'Participants', href: '/jri/participants' },
              { label: 'New' },
            ]}
          />
          <h1 className="text-3xl font-bold text-slate-900 mt-4">Add Job Ready Indy Participant</h1>
        </div>

        <form
          action="/api/admin/jri/participants"
          method="POST"
          className="bg-white rounded-xl shadow-sm border p-6 space-y-5"
        >
          <div>
            <label className="block text-sm font-medium text-slate-900 mb-1">Student</label>
            <select
              name="user_id"
              required
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue-500"
            >
              <option value="">Select a student…</option>
              {(students || []).map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.full_name} — {s.email}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-900 mb-1">Program</label>
            <select
              name="program"
              required
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue-500"
            >
              <option value="">Select a program…</option>
              {(programs ?? []).map((p) => (
                <option key={p.id} value={p.title}>{p.title}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-900 mb-1">Status</label>
            <select
              name="status"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue-500"
            >
              <option value="pending">Pending</option>
              <option value="active">Active</option>
              <option value="completed">Completed</option>
              <option value="withdrawn">Withdrawn</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-900 mb-1">Enrollment Date</label>
            <input
              type="date"
              name="enrolled_at"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-900 mb-1">
              Employment Status
            </label>
            <select
              name="employment_status"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue-500"
            >
              <option value="unemployed">Unemployed</option>
              <option value="employed">Employed</option>
              <option value="training">In Training</option>
            </select>
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="submit"
              className="bg-brand-blue-600 text-white px-5 py-2 rounded-lg hover:bg-brand-blue-700 text-sm font-medium"
            >
              Add Participant
            </button>
            <Link
              href="/jri/participants"
              className="border border-slate-300 text-slate-900 px-5 py-2 rounded-lg hover:bg-slate-50 text-sm"
            >
              Cancel
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
