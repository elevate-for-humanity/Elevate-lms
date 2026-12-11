import { IMAGE_LOADING_BLUR } from '@/lib/ui/blur-placeholder';
import Image from 'next/image';
import { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Settings, User, Mail, Phone, Bell } from 'lucide-react';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { updateInstructorProfile } from './actions';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const metadata: Metadata = {
  title: 'Settings | Instructor Portal',
  description: 'Manage your instructor account settings.',
};

export const dynamic = 'force-dynamic';

export default async function InstructorSettingsPage() {
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;


  // Guard against null user
  if (!user) redirect('/login');
  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !['instructor', 'admin'].includes(profile.role)) {
    redirect('/');
  }

  return (
    <div className="min-h-screen bg-white">
      {/* Hero Image */}
      <section className="relative h-[160px] sm:h-[220px] md:h-[280px] overflow-hidden">
        <Image placeholder="blur" blurDataURL={IMAGE_LOADING_BLUR}
          src="/images/pages/instructor-page-12.webp"
          alt="Instructor portal"
          fill
          sizes="100vw"
          className="object-cover"
          priority
        />
      </section>
      {/* Breadcrumbs */}
      <div className="bg-white border-b">
        <div className="max-w-6xl mx-auto px-4 py-3">
          <Breadcrumbs
            items={[{ label: 'Instructor', href: '/instructor' }, { label: 'Settings' }]}
          />
        </div>
      </div>

      <div className="bg-white border-b">
        <div className="max-w-4xl mx-auto px-4 py-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Account Settings</h1>
              <p className="text-slate-700">Manage your profile and preferences</p>
            </div>
            <Link
              href="/instructor/dashboard"
              className="px-4 py-2 text-slate-700 hover:text-slate-900"
            >
              ← Dashboard
            </Link>
          </div>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 py-8">
        {/* Profile */}
        <div className="bg-white rounded-lg shadow-sm border p-6 mb-6">
          <div className="flex items-center gap-3 mb-6">
            <User className="w-6 h-6 text-brand-blue-600" />
            <h2 className="text-lg font-semibold">Profile Information</h2>
          </div>

          <form action={updateInstructorProfile} className="space-y-4">
            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-900 mb-1">Full Name</label>
                <input
                  name="full_name"
                  type="text"
                  defaultValue={profile.full_name || ''}
                  className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-900 mb-1">Title</label>
                <input
                  name="title"
                  type="text"
                  defaultValue={profile.title || ''}
                  placeholder="e.g., Senior Instructor"
                  className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-500"
                />
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-900 mb-1">Email</label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-700" />
                  <input
                    name="email"
                    type="email"
                    defaultValue={profile.email || user.email || ''}
                    className="w-full pl-10 pr-4 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-900 mb-1">Phone</label>
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-700" />
                  <input
                    name="phone"
                    type="tel"
                    defaultValue={profile.phone || ''}
                    className="w-full pl-10 pr-4 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-500"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-900 mb-1">Bio</label>
              <textarea
                name="bio"
                rows={3}
                defaultValue={profile.bio || ''}
                className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-500"
                placeholder="Brief bio for your instructor profile..."
              />
            </div>

            <button
              type="submit"
              className="px-6 py-2 bg-brand-blue-600 text-white rounded-lg hover:bg-brand-blue-700 font-medium transition-colors"
            >
              Save Profile
            </button>
          </form>
        </div>

        {/* Notifications */}
        <div className="bg-white rounded-lg shadow-sm border p-6">
          <div className="flex items-center gap-3 mb-6">
            <Bell className="w-6 h-6 text-brand-orange-600" />
            <h2 className="text-lg font-semibold">Notifications</h2>
          </div>

          <div className="space-y-4">
            <label className="flex items-center justify-between p-3 bg-white rounded-lg cursor-pointer">
              <div>
                <div className="font-medium">New Enrollments</div>
                <div className="text-sm text-slate-700">
                  Get notified when students enroll in your courses
                </div>
              </div>
              <input
                type="checkbox"
                defaultChecked
                className="w-5 h-5 text-brand-blue-600 rounded"
              />
            </label>

            <label className="flex items-center justify-between p-3 bg-white rounded-lg cursor-pointer">
              <div>
                <div className="font-medium">Student Messages</div>
                <div className="text-sm text-slate-700">
                  Get notified when students send you messages
                </div>
              </div>
              <input
                type="checkbox"
                defaultChecked
                className="w-5 h-5 text-brand-blue-600 rounded"
              />
            </label>

            <label className="flex items-center justify-between p-3 bg-white rounded-lg cursor-pointer">
              <div>
                <div className="font-medium">Course Completions</div>
                <div className="text-sm text-slate-700">
                  Get notified when students complete your courses
                </div>
              </div>
              <input
                type="checkbox"
                defaultChecked
                className="w-5 h-5 text-brand-blue-600 rounded"
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
