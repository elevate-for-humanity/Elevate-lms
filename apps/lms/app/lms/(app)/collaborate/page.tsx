import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import {
  Users,
  Video,
  FileText,
  Calendar,
  Plus,
  MessageSquare,
  Share2,
  Clock,
  ChevronRight,
} from 'lucide-react';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Collaborate | LMS',
  description: 'Work together with classmates on projects, study sessions, and group assignments.',
};

const collaborationTools = [
  {
    title: 'Study Groups',
    description: 'Join or create study groups for your courses',
    icon: Users,
    href: '/lms/groups',
    color: 'blue',
  },
  {
    title: 'Video Meetings',
    description: 'Schedule and join virtual study sessions',
    icon: Video,
    href: '/lms/collaborate/meetings',
    color: 'green',
  },
  {
    title: 'Shared Documents',
    description: 'Collaborate on notes and study materials',
    icon: FileText,
    href: '/lms/collaborate/documents',
    color: 'blue',
  },
  {
    title: 'Group Calendar',
    description: 'Coordinate schedules with your study partners',
    icon: Calendar,
    href: '/lms/calendar',
    color: 'orange',
  },
];

export default async function CollaboratePage() {
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) {
    redirect('/login?redirect=/lms/collaborate');
  }

  const [{ data: memberships }, { data: sessions }] = await Promise.all([
    supabase.from('study_group_members').select('study_group_id').eq('user_id', user.id),
    supabase
      .from('study_sessions')
      .select('id,title,scheduled_at,meeting_url')
      .eq('host_id', user.id)
      .gte('scheduled_at', new Date().toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(5),
  ]);
  const groupIds = [...new Set((memberships ?? []).map((m: any) => m.study_group_id).filter(Boolean))];
  const { data: groups } = groupIds.length
    ? await supabase.from('study_groups').select('id,name,description').in('id', groupIds)
    : { data: [] };

  return (
    <div className="min-h-screen bg-white">
      {/* Breadcrumbs */}
      <div className="bg-white border-b">
        <div className="max-w-6xl mx-auto px-4 py-3">
          <Breadcrumbs
            items={[{ label: 'LMS', href: '/lms/dashboard' }, { label: 'Collaborate' }]}
          />
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-3">
              <Users className="w-8 h-8 text-brand-blue-600" />
              Collaborate
            </h1>
            <p className="text-slate-700 mt-1">
              Work together with classmates on projects and study sessions
            </p>
          </div>
          <Link href="/lms/groups?create=1" className="flex items-center gap-2 px-4 py-2 bg-brand-blue-600 text-white rounded-lg hover:bg-brand-blue-700">
            <Plus className="w-5 h-5" />
            Create Group
          </Link>
        </div>

        {/* Collaboration Tools */}
        <div className="grid md:grid-cols-2 gap-6 mb-12">
          {collaborationTools.map((tool, index) => (
            <Link
              key={index}
              href={tool.href}
              className="bg-white rounded-xl p-6 shadow-sm border hover:border-brand-blue-300 hover:shadow-md transition-all"
            >
              <div className="flex items-start gap-4">
                <div
                  className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${
                    tool.color === 'blue'
                      ? 'bg-brand-blue-100'
                      : tool.color === 'green'
                        ? 'bg-brand-green-100'
                        : tool.color === 'blue'
                          ? 'bg-brand-blue-100'
                          : 'bg-brand-orange-100'
                  }`}
                >
                  <tool.icon
                    className={`w-6 h-6 ${
                      tool.color === 'blue'
                        ? 'text-brand-blue-600'
                        : tool.color === 'green'
                          ? 'text-brand-green-600'
                          : tool.color === 'blue'
                            ? 'text-brand-blue-600'
                            : 'text-brand-orange-600'
                    }`}
                  />
                </div>
                <div className="flex-1">
                  <h3 className="font-semibold text-slate-900">{tool.title}</h3>
                  <p className="text-slate-700 text-sm mt-1">{tool.description}</p>
                </div>
                <ChevronRight className="w-5 h-5 text-slate-700" />
              </div>
            </Link>
          ))}
        </div>

        {/* Active Collaborations */}
        <div className="grid lg:grid-cols-2 gap-8">
          {/* My Groups */}
          <div className="bg-white rounded-xl shadow-sm border">
            <div className="p-6 border-b flex items-center justify-between">
              <h2 className="font-semibold text-slate-900">My Study Groups</h2>
              <Link
                href="/lms/groups"
                className="text-brand-blue-600 hover:text-brand-blue-700 text-sm font-medium"
              >
                View All
              </Link>
            </div>
            <div className="p-6">
              {(groups ?? []).length > 0 ? (
                <ul className="space-y-3">
                  {(groups ?? []).map((group: any) => (
                    <li key={group.id}>
                      <Link href="/lms/groups" className="block rounded-lg border border-slate-200 p-4 hover:border-brand-blue-300">
                        <span className="font-medium text-slate-900">{group.name}</span>
                        {group.description && <span className="mt-1 block text-sm text-slate-700">{group.description}</span>}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-center py-8">
                  <Users className="w-12 h-12 text-slate-700 mx-auto mb-4" />
                  <h3 className="font-medium text-slate-900 mb-2">No groups yet</h3>
                  <p className="text-slate-700 text-sm mb-4">Join a study group or create your own</p>
                  <Link href="/lms/groups" className="text-brand-blue-600 hover:text-brand-blue-700 font-medium text-sm">
                    Browse Study Groups →
                  </Link>
                </div>
              )}
            </div>
          </div>

          {/* Upcoming Sessions */}
          <div className="bg-white rounded-xl shadow-sm border">
            <div className="p-6 border-b flex items-center justify-between">
              <h2 className="font-semibold text-slate-900">Upcoming Sessions</h2>
              <Link
                href="/lms/collaborate/meetings"
                className="text-brand-blue-600 hover:text-brand-blue-700 text-sm font-medium"
              >
                Schedule
              </Link>
            </div>
            <div className="p-6">
              {(sessions ?? []).length > 0 ? (
                <ul className="space-y-3">
                  {(sessions ?? []).map((session: any) => (
                    <li key={session.id} className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 p-4">
                      <div>
                        <p className="font-medium text-slate-900">{session.title}</p>
                        <p className="text-sm text-slate-700">{session.scheduled_at ? new Date(session.scheduled_at).toLocaleString('en-US') : ''}</p>
                      </div>
                      {session.meeting_url && (
                        <Link href={session.meeting_url} className="shrink-0 rounded-lg bg-brand-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-blue-700">Join</Link>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-center py-8">
                  <Calendar className="w-12 h-12 text-slate-700 mx-auto mb-4" />
                  <h3 className="font-medium text-slate-900 mb-2">No upcoming sessions</h3>
                  <p className="text-slate-700 text-sm mb-4">Schedule a study session with your group</p>
                  <Link href="/lms/collaborate/meetings" className="text-brand-blue-600 hover:text-brand-blue-700 font-medium text-sm">
                    Schedule Session →
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Tips */}
        <div className="mt-8 bg-brand-blue-50 rounded-xl p-6">
          <h3 className="font-semibold text-slate-900 mb-4">Collaboration Tips</h3>
          <div className="grid md:grid-cols-3 gap-4 text-sm text-slate-900">
            <div className="flex items-start gap-2">
              <MessageSquare className="w-5 h-5 text-brand-blue-600 flex-shrink-0 mt-0.5" />
              <span>Use the chat feature to stay connected with your study partners</span>
            </div>
            <div className="flex items-start gap-2">
              <Share2 className="w-5 h-5 text-brand-blue-600 flex-shrink-0 mt-0.5" />
              <span>Share notes and resources in your group's shared documents</span>
            </div>
            <div className="flex items-start gap-2">
              <Clock className="w-5 h-5 text-brand-blue-600 flex-shrink-0 mt-0.5" />
              <span>Schedule regular study sessions to stay on track</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
