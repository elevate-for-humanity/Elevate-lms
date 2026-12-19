import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import {
  Video,
  Plus,
  Calendar,
  Clock,
  Users,
  ExternalLink,
  Copy,
  Settings,
  ChevronRight,
} from 'lucide-react';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { ScheduleStudySession, JoinWithCode, CopyMeetingCode } from '@/components/lms/StudySessionActions';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Video Meetings | Collaborate | LMS',
  description: 'Schedule and join virtual study sessions with your classmates.',
};

export default async function MeetingsPage() {
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) {
    redirect('/login?redirect=/lms/collaborate/meetings');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, avatar_url')
    .eq('id', user.id)
    .maybeSingle();

  // Fetch user's scheduled meetings from study_sessions if table exists
  let upcomingMeetings: any[] = [];
  try {
    const { data: meetings } = await supabase
      .from('study_sessions')
      .select('id, title, description, scheduled_at, duration_minutes, meeting_url, host_id')
      .or(`host_id.eq.${user.id}`)
      .gte('scheduled_at', new Date().toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(10);
    upcomingMeetings = meetings || [];
  } catch {
    // Table may not exist yet
  }
  const { data: pastMeetings } = await supabase
    .from('study_sessions')
    .select('id, title, description, scheduled_at, duration_minutes, meeting_url, host_id')
    .eq('host_id', user.id)
    .lt('scheduled_at', new Date().toISOString())
    .order('scheduled_at', { ascending: false })
    .limit(10);

  return (
    <div className="min-h-screen bg-white">
      {/* Breadcrumbs */}
      <div className="bg-white border-b">
        <div className="max-w-6xl mx-auto px-4 py-3">
          <Breadcrumbs
            items={[
              { label: 'LMS', href: '/lms/dashboard' },
              { label: 'Collaborate', href: '/lms/collaborate' },
              { label: 'Meetings' },
            ]}
          />
        </div>
      </div>

      {/* Hero Section */}
      <div className="bg-gradient-to-r from-brand-green-600 to-teal-600 text-white">
        <div className="max-w-6xl mx-auto px-4 py-12">
          <div className="flex items-center gap-4 mb-4">
            <div className="w-16 h-16 bg-white/20 rounded-2xl flex items-center justify-center">
              <Video className="w-8 h-8" />
            </div>
            <div>
              <h1 className="text-3xl font-bold">Video Meetings</h1>
              <p className="text-brand-green-100 mt-1">Schedule and join virtual study sessions</p>
            </div>
          </div>
          <div className="mt-6">
            <ScheduleStudySession />
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 py-8">
        <div className="grid lg:grid-cols-3 gap-8">
          {/* Main Content */}
          <div className="lg:col-span-2 space-y-6">
            {/* Upcoming Meetings */}
            <div className="bg-white rounded-xl shadow-sm border">
              <div className="p-6 border-b flex items-center justify-between">
                <h2 className="font-semibold text-slate-900">Upcoming Meetings</h2>
                <Link
                  href="/lms/calendar"
                  className="text-brand-green-600 hover:text-brand-green-700 text-sm font-medium"
                >
                  View Calendar
                </Link>
              </div>

              {upcomingMeetings.length > 0 ? (
                <div className="divide-y">
                  {upcomingMeetings.map((meeting: any) => (
                    <div key={meeting.id} className="p-6 hover:bg-white">
                      <div className="flex items-start justify-between">
                        <div className="flex gap-4">
                          <div className="w-12 h-12 bg-brand-green-100 rounded-xl flex items-center justify-center flex-shrink-0">
                            <Video className="w-6 h-6 text-brand-green-600" />
                          </div>
                          <div>
                            <h3 className="font-semibold text-slate-900">{meeting.title}</h3>
                            <p className="text-sm text-slate-700 mt-1">{meeting.description}</p>
                            <div className="flex items-center gap-4 mt-2 text-sm text-slate-700">
                              <span className="flex items-center gap-1">
                                <Calendar className="w-4 h-4" />
                                {new Date(meeting.scheduled_at).toLocaleDateString()}
                              </span>
                              <span className="flex items-center gap-1">
                                <Clock className="w-4 h-4" />
                                {new Date(meeting.scheduled_at).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-col gap-2">
                          {meeting.meeting_url ? (
                            <Link href={meeting.meeting_url} className="px-4 py-2 bg-brand-green-600 text-white rounded-lg hover:bg-brand-green-700 text-sm font-medium text-center">
                              Join
                            </Link>
                          ) : null}
                          <CopyMeetingCode sessionId={meeting.id} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-12 text-center">
                  <Calendar className="w-16 h-16 text-slate-700 mx-auto mb-4" />
                  <h3 className="text-lg font-semibold text-slate-900 mb-2">
                    No upcoming meetings
                  </h3>
                  <p className="text-slate-700 mb-6">
                    Schedule a study session with your classmates or join an existing one.
                  </p>
                  <div className="flex justify-center [&_button]:!bg-brand-green-600 [&_button]:!text-white">
                    <ScheduleStudySession variant="empty" />
                  </div>
                </div>
              )}
            </div>

            {/* Past Meetings */}
            <div className="bg-white rounded-xl shadow-sm border">
              <div className="p-6 border-b">
                <h2 className="font-semibold text-slate-900">Recent Meetings</h2>
              </div>
              {(pastMeetings ?? []).length > 0 ? (
                <div className="divide-y">
                  {(pastMeetings ?? []).map((meeting: any) => (
                    <div key={meeting.id} className="p-6">
                      <h3 className="font-semibold text-slate-900">{meeting.title}</h3>
                      <p className="text-sm text-slate-700">
                        {meeting.scheduled_at ? new Date(meeting.scheduled_at).toLocaleString('en-US') : ''}
                        {meeting.duration_minutes ? ` · ${meeting.duration_minutes} minutes` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-6 text-center text-slate-700">
                  <p>No past meetings yet. Sessions you host will be listed here after they end.</p>
                </div>
              )}
            </div>
          </div>

          {/* Sidebar */}
          <div className="space-y-6">
            {/* Quick Actions */}
            <div className="bg-white rounded-xl shadow-sm border p-6">
              <h3 className="font-semibold text-slate-900 mb-4">Quick Actions</h3>
              <div className="space-y-3">
                <ScheduleStudySession variant="sidebar" />
                <JoinWithCode />
              </div>
            </div>

            {/* Meeting Tips */}
            <div className="bg-brand-green-50 rounded-xl p-6">
              <h3 className="font-semibold text-slate-900 mb-3">Meeting Tips</h3>
              <ul className="space-y-2 text-sm text-slate-900">
                <li className="flex items-start gap-2">
                  <span className="text-brand-green-600 mt-0.5">•</span>
                  Test your audio and video before joining
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-brand-green-600 mt-0.5">•</span>
                  Find a quiet space with good lighting
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-brand-green-600 mt-0.5">•</span>
                  Have your study materials ready
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-brand-green-600 mt-0.5">•</span>
                  Use screen share to collaborate on notes
                </li>
              </ul>
            </div>

            {/* Settings Link */}
            <Link
              href="/account/settings"
              className="flex items-center justify-between p-4 bg-white rounded-xl shadow-sm border hover:border-slate-300"
            >
              <div className="flex items-center gap-3">
                <Settings className="w-5 h-5 text-slate-700" />
                <span className="font-medium text-slate-900">Meeting Settings</span>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-700" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
