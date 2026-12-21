import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'New Announcement | Instructor Portal', robots: { index: false } };

export default async function NewAnnouncementPage() {
  const { user } = await requireRole(['instructor', 'admin', 'staff', 'super_admin']);

  async function createAnnouncement(formData: FormData) {
    'use server';
    const title = String(formData.get('title') ?? '').trim();
    const body = String(formData.get('body') ?? '').trim();
    if (!title || !body) redirect('/instructor/announcements/new?error=missing');
    const db = await requireAdminClient();
    const { error } = await db.from('announcements').insert({
      title,
      body,
      published: formData.get('published') === 'on',
      audience: String(formData.get('audience') ?? 'student'),
      author_id: user.id,
      content: body,
    });
    if (error) redirect('/instructor/announcements/new?error=save');
    redirect('/instructor/announcements');
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-2xl mx-auto px-4 py-8">
        <Breadcrumbs items={[{ label: 'Instructor', href: '/instructor' }, { label: 'Announcements', href: '/instructor/announcements' }, { label: 'New' }]} />
        <h1 className="text-2xl font-extrabold text-slate-900 mt-4 mb-6">New Announcement</h1>
        <form action={createAnnouncement} className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Title</span>
            <input name="title" required className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Message</span>
            <textarea name="body" required rows={6} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Audience</span>
            <select name="audience" className="w-full rounded-lg border border-slate-300 px-3 py-2">
              <option value="student">Students</option>
              <option value="all">Everyone</option>
              <option value="staff">Staff</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="published" defaultChecked /> Publish immediately
          </label>
          <div className="flex gap-3">
            <button type="submit" className="rounded-lg bg-brand-blue-600 px-4 py-2 font-semibold text-white hover:bg-brand-blue-700">Create Announcement</button>
            <Link href="/instructor/announcements" className="rounded-lg border border-slate-300 px-4 py-2">Cancel</Link>
          </div>
        </form>
      </div>
    </div>
  );
}
