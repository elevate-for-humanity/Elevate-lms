import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { blurDataURL } from '@/lib/ui/blur-placeholder';

import { Metadata } from 'next';

import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Image from 'next/image';
import { BookOpen, Award, Briefcase } from 'lucide-react';

import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  alternates: {
    canonical: 'https://www.elevateforhumanity.org/lms/integrations',
  },
  title: 'Integrations',
  description: 'Connect with external learning tools and platforms.',
};

export default async function IntegrationsPage() {
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) {
    redirect('/login');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  // Fetch enrollments then hydrate course details separately (no FK on course_id)
  const { data: rawIntEnrollments } = await supabase
    .from('program_enrollments')
    .select('id, status, course_id, progress_percent, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });
  const intCourseIds = [
    ...new Set((rawIntEnrollments || []).map((e: any) => e.course_id).filter(Boolean)),
  ];
  const { data: intCourses } = intCourseIds.length
    ? await supabase
        .from('courses')
        .select('id, title, description, thumbnail_url')
        .in('id', intCourseIds)
    : { data: [] };
  const intCourseMap = Object.fromEntries((intCourses || []).map((c: any) => [c.id, c]));
  const enrollments = (rawIntEnrollments || []).map((e: any) => ({
    ...e,
    courses: intCourseMap[e.course_id] ?? null,
  }));

  const { count: activeCourses } = await supabase
    .from('program_enrollments')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .eq('status', 'active');

  const { count: completedCourses } = await supabase
    .from('program_enrollments')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .eq('status', 'completed');

  const { data: rawRecentProgress } = await supabase
    .from('lesson_progress')
    .select('id, course_id, lesson_id, progress_percent, completed, updated_at')
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false })
    .limit(5);
  const progCourseIds = [
    ...new Set((rawRecentProgress || []).map((p: any) => p.course_id).filter(Boolean)),
  ];
  const { data: progCourses } = progCourseIds.length
    ? await supabase.from('courses').select('id, title').in('id', progCourseIds)
    : { data: [] };
  const progCourseMap = Object.fromEntries((progCourses || []).map((c: any) => [c.id, c]));
  const recentProgress = (rawRecentProgress || []).map((p: any) => ({
    ...p,
    progress_percentage: p.progress_percent,
    courses: progCourseMap[p.course_id] ?? null,
  }));

  const { data: studySessions } = await supabase
    .from('study_sessions')
    .select('id,title,description,scheduled_at,duration_minutes,meeting_url,status')
    .eq('host_id', user.id)
    .gte('scheduled_at', new Date().toISOString())
    .order('scheduled_at', { ascending: true })
    .limit(10);

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs items={[{ label: 'My Programs', href: '/lms/courses' }, { label: 'Integrations' }]} />
      </div>
      {/* Hero Section */}
      <section className="relative h-48 md:h-64 overflow-hidden">
          <Image
            placeholder="blur"
            blurDataURL="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQDwADhQGAWjR9awAAAABJRU5ErkJggg=="
          src="/images/pages/lms-page-3.webp"
          alt="Integrations"
          fill
          className="object-cover"
          quality={90}
          priority
          sizes="100vw" 
        />
      </section>

      {/* Content Section */}
      <section className="py-16">
        <div className="container mx-auto px-4">
          <div className="max-w-7xl mx-auto">
            {/* Feature Grid */}
            <div className="grid md:grid-cols-2 gap-12 items-center mb-16">
              <div>
                <h2 className="text-2xl md:text-3xl font-bold mb-6">Integrations</h2>
                <p className="text-black mb-6">
                  Connect with external learning tools and platforms. workforce training and career
                  success.
                </p>
                <ul className="space-y-3">
                  <li className="flex items-start">
                    <span className="text-slate-400 flex-shrink-0">•</span>
                    <span>Free training for eligible participants</span>
                  </li>
                  <li className="flex items-start">
                    <span className="text-slate-400 flex-shrink-0">•</span>
                    <span>Industry-standard certifications</span>
                  </li>
                  <li className="flex items-start">
                    <span className="text-slate-400 flex-shrink-0">•</span>
                    <span>Career support and job placement</span>
                  </li>
                </ul>
              </div>
              <div className="relative h-96 rounded-2xl overflow-hidden shadow-xl">
                <Image
                  src="/images/pages/lms-page-10.webp"
                  alt="Platform integrations"
                  fill
                  className="object-cover"
                  quality={90}
                  sizes="(max-width: 768px) 100vw, 50vw" 
                />
              </div>
            </div>

            {/* Feature Cards */}
            <div className="grid md:grid-cols-3 gap-8">
              <div className="bg-white rounded-lg shadow-sm border p-6">
                <BookOpen className="w-8 h-8 text-brand-blue-600 mb-4" />
                <h3 className="text-lg font-semibold mb-3">Learn</h3>
                <p className="text-black">Access quality training programs</p>
              </div>
              <div className="bg-white rounded-lg shadow-sm border p-6">
                <Award aria-label="award" className="w-8 h-8 text-brand-green-600 mb-4" />
                <h3 className="text-lg font-semibold mb-3">Certify</h3>
                <p className="text-black">Earn industry certifications</p>
              </div>
              <div className="bg-white rounded-lg shadow-sm border p-6">
                <Briefcase className="w-8 h-8 text-brand-blue-600 mb-4" />
                <h3 className="text-lg font-semibold mb-3">Work</h3>
                <p className="text-black">Get hired in your field</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-16 bg-brand-blue-700">
        <div className="container mx-auto px-4">
          <div className="max-w-4xl mx-auto text-center">
            <h2 className="text-2xl md:text-3xl font-bold mb-4">Need Help?</h2>
            <p className="text-base md:text-lg text-brand-blue-100 mb-8">
              Contact support if you have questions about the learning platform or need assistance.
            </p>
            <div className="flex flex-wrap gap-4 justify-center">
              <Link
                href="/lms/support"
                className="bg-white text-brand-blue-700 px-8 py-4 rounded-lg font-semibold hover:bg-white text-lg"
              >
                Apply Now
              </Link>
              <Link
                href="/lms/dashboard"
                className="bg-brand-blue-800 text-white px-8 py-4 rounded-lg font-semibold hover:bg-brand-blue-600 border-2 border-white text-lg"
              >
                Browse Programs
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Video meetings: only real scheduled study sessions */}
      <section className="max-w-7xl mx-auto px-4 py-8">
        <h2 className="text-2xl font-bold text-slate-900 mb-2">Your Video Meetings</h2>
        <p className="text-slate-700 mb-6">Study sessions you have scheduled. Join from the meeting room link on each session.</p>
        {(studySessions ?? []).length > 0 ? (
          <div className="divide-y rounded-xl border border-slate-200 bg-white">
            {(studySessions ?? []).map((session: any) => (
              <div key={session.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
                <div>
                  <h3 className="font-semibold text-slate-900">{session.title || 'Study session'}</h3>
                  {session.description && <p className="text-sm text-slate-700">{session.description}</p>}
                  <p className="text-sm text-slate-500">
                    {session.scheduled_at ? new Date(session.scheduled_at).toLocaleString('en-US') : 'Time not set'}
                    {session.duration_minutes ? ` · ${session.duration_minutes} minutes` : ''}
                  </p>
                </div>
                {session.meeting_url ? (
                  <Link href={session.meeting_url} className="rounded-lg bg-brand-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-blue-700">Join</Link>
                ) : (
                  <Link href="/lms/collaborate/meetings" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50">Open Meetings</Link>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
            <p className="text-slate-700 mb-4">No upcoming video meetings are scheduled for your account.</p>
            <Link href="/lms/collaborate/meetings" className="inline-block rounded-lg bg-brand-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-blue-700">Schedule a Study Session</Link>
          </div>
        )}
      </section>
    </div>
  );
}
