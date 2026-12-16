import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import {
  Briefcase,
  Award,
  FileText,
  Plus,
  ExternalLink,
  Download,
  Share2,
  Eye,
  Calendar,
  Trophy,
  Flame,
  Star,
} from 'lucide-react';
import { StreakTracker } from '@/components/gamification/StreakTracker';
import { PointsDisplay } from '@/components/gamification/PointsDisplay';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { PortfolioHeaderActions, AddPortfolioProject } from '@/components/lms/PortfolioActions';
import CertificateDownload from '@/components/CertificateDownload';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'My Portfolio | LMS',
  description: 'Showcase your achievements, certificates, and completed projects.',
};

export default async function PortfolioPage() {
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) {
    redirect('/login?redirect=/lms/portfolio');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  // Fetch certificates
  const { data: certificates } = await supabase
    .from('certificates')
    .select('*')
    .eq('user_id', user.id)
    .order('issued_date', { ascending: false });

  // Fetch completed enrollments then hydrate course details separately
  const { data: rawCompleted } = await supabase
    .from('program_enrollments')
    .select('id, status, course_id, completed_at, progress_percent')
    .eq('user_id', user.id)
    .eq('status', 'completed')
    .order('completed_at', { ascending: false });

  const completedCourseIds = [
    ...new Set((rawCompleted || []).map((e: any) => e.course_id).filter(Boolean)),
  ];
  const { data: completedCoursesData } = completedCourseIds.length
    ? await supabase
        .from('courses')
        .select('id, title, description, thumbnail_url, slug')
        .in('id', completedCourseIds)
    : { data: [] };
  const completedCourseMap = Object.fromEntries(
    (completedCoursesData || []).map((c: any) => [c.id, c]),
  );
  const completedCourses = (rawCompleted || []).map((e: any) => ({
    ...e,
    course: completedCourseMap[e.course_id] ?? null,
  }));

  const [{ data: projects }, { data: earnedBadges }] = await Promise.all([
    supabase.from('portfolio_projects').select('id,title,description,project_url,created_at').eq('user_id', user.id).order('created_at', { ascending: false }),
    supabase.from('user_badges').select('badge_id,awarded_at').eq('user_id', user.id).order('awarded_at', { ascending: false }).limit(3),
  ]);
  const badgeIds = [...new Set((earnedBadges ?? []).map((b: any) => b.badge_id).filter(Boolean))];
  const { data: badgeDefs } = badgeIds.length
    ? await supabase.from('badge_definitions').select('id,name').in('id', badgeIds)
    : { data: [] };
  const badgeName = Object.fromEntries((badgeDefs ?? []).map((b: any) => [b.id, b.name]));

  return (
    <div className="min-h-screen bg-white">
      {/* Breadcrumbs */}
      <div className="bg-white border-b">
        <div className="max-w-6xl mx-auto px-4 py-3">
          <Breadcrumbs
            items={[{ label: 'LMS', href: '/lms/dashboard' }, { label: 'My Portfolio' }]}
          />
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-3">
              <Briefcase className="w-8 h-8 text-brand-blue-600" />
              My Portfolio
            </h1>
            <p className="text-slate-700 mt-1">
              Showcase your achievements and share with employers
            </p>
          </div>
          <PortfolioHeaderActions />
        </div>

        {/* Stats */}
        <div className="grid md:grid-cols-3 gap-6 mb-8">
          <div className="bg-white rounded-xl p-6 shadow-sm border">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-brand-green-100 rounded-xl flex items-center justify-center">
                <Award aria-label="award" className="w-6 h-6 text-brand-green-600" />
              </div>
              <div>
                <div className="text-2xl font-bold text-slate-900">{certificates?.length || 0}</div>
                <div className="text-slate-700 text-sm">Certificates Earned</div>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-6 shadow-sm border">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-brand-blue-100 rounded-xl flex items-center justify-center">
                <span className="text-slate-400 flex-shrink-0">•</span>
              </div>
              <div>
                <div className="text-2xl font-bold text-slate-900">
                  {completedCourses?.length || 0}
                </div>
                <div className="text-slate-700 text-sm">Courses Completed</div>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-6 shadow-sm border">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-brand-blue-100 rounded-xl flex items-center justify-center">
                <FileText className="w-6 h-6 text-brand-blue-600" />
              </div>
              <div>
                <div className="text-2xl font-bold text-slate-900">{(projects ?? []).length}</div>
                <div className="text-slate-700 text-sm">Projects Added</div>
              </div>
            </div>
          </div>
        </div>

        <div className="grid lg:grid-cols-3 gap-8">
          {/* Certificates */}
          <div className="lg:col-span-2">
            <div className="bg-white rounded-xl shadow-sm border">
              <div className="p-6 border-b">
                <h2 className="font-semibold text-slate-900 flex items-center gap-2">
                  <Award aria-label="award" className="w-5 h-5 text-yellow-600" />
                  Certificates & Credentials
                </h2>
              </div>
              {certificates && certificates.length > 0 ? (
                <div className="divide-y">
                  {certificates.map((cert: any) => (
                    <div key={cert.id} className="p-6 hover:bg-white">
                      <div className="flex items-start justify-between">
                        <div>
                          <h3 className="font-medium text-slate-900">{cert.title || cert.course_title || cert.program_name || 'Certificate'}</h3>
                          <p className="text-sm text-slate-700 mt-1">{cert.issuer}</p>
                          <div className="flex items-center gap-4 mt-2 text-sm text-slate-700">
                            <span className="flex items-center gap-1">
                              <Calendar className="w-4 h-4" />
                              {(cert.issued_at || cert.issued_date) ? `Issued ${new Date(cert.issued_at || cert.issued_date).toLocaleDateString()}` : 'Issued'}
                            </span>
                            {(cert.credential_id || cert.certificate_number) && <span>ID: {cert.credential_id || cert.certificate_number}</span>}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Link href="/lms/certificates" className="p-2 hover:bg-slate-50 rounded-lg" title="View certificate" aria-label="View certificate">
                            <Eye className="w-4 h-4 text-slate-700" />
                          </Link>
                          <CertificateDownload certificateId={cert.id} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-12 text-center">
                  <Award aria-label="award" className="w-12 h-12 text-slate-700 mx-auto mb-4" />
                  <h3 className="font-medium text-slate-900 mb-2">No certificates yet</h3>
                  <p className="text-slate-700 text-sm mb-4">
                    Complete courses to earn certificates and credentials
                  </p>
                  <Link
                    href="/lms/courses"
                    className="text-brand-blue-600 hover:text-brand-blue-700 font-medium text-sm"
                  >
                    Browse Courses →
                  </Link>
                </div>
              )}
            </div>

            {/* Completed Courses */}
            <div className="bg-white rounded-xl shadow-sm border mt-6">
              <div className="p-6 border-b">
                <h2 className="font-semibold text-slate-900 flex items-center gap-2">
                  <span className="text-slate-400 flex-shrink-0">•</span>
                  Completed Courses
                </h2>
              </div>
              {completedCourses && completedCourses.length > 0 ? (
                <div className="divide-y">
                  {completedCourses.map((enrollment: any) => (
                    <div key={enrollment.id} className="p-6 hover:bg-white">
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="font-medium text-slate-900">
                            {enrollment.course?.title || 'Course'}
                          </h3>
                          <p className="text-sm text-slate-700 mt-1">
                            Completed {new Date(enrollment.completed_at).toLocaleDateString()}
                          </p>
                        </div>
                        <Link
                          href={`/lms/courses/${enrollment.course_id}`}
                          className="text-brand-blue-600 hover:text-brand-blue-700 text-sm font-medium"
                        >
                          View Course
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-12 text-center">
                  <span className="text-slate-400 flex-shrink-0">•</span>
                  <h3 className="font-medium text-slate-900 mb-2">No completed courses</h3>
                  <p className="text-slate-700 text-sm">Your completed courses will appear here</p>
                </div>
              )}
            </div>
          </div>

          {/* Sidebar */}
          <div className="lg:col-span-1">
            {/* Add Project */}
            <div className="bg-white rounded-xl p-6 shadow-sm border mb-6">
              <h2 className="font-semibold text-slate-900 mb-4">Add to Portfolio</h2>
              <p className="text-slate-700 text-sm mb-4">
                Showcase your work by adding projects, case studies, or work samples.
              </p>
              <AddPortfolioProject />
              {(projects ?? []).length > 0 && (
                <ul className="mt-4 space-y-3">
                  {(projects ?? []).map((project: any) => (
                    <li key={project.id} className="rounded-lg border border-slate-200 p-3">
                      <p className="font-medium text-slate-900">{project.title}</p>
                      {project.description && <p className="text-sm text-slate-700">{project.description}</p>}
                      {project.project_url && (
                        <a href={project.project_url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-brand-blue-700 underline">View project</a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Gamification Stats */}
            <div className="bg-brand-orange-500 rounded-xl p-6 mb-6">
              <PointsDisplay userId={user.id} />
            </div>

            {/* Learning Streak */}
            <div className="mb-6">
              <StreakTracker userId={user.id} />
            </div>

            {/* Portfolio Tips */}
            <div className="bg-brand-blue-50 rounded-xl p-6">
              <h2 className="font-semibold text-slate-900 mb-4">Portfolio Tips</h2>
              <ul className="space-y-3 text-sm text-slate-900">
                <li className="flex items-start gap-2">
                  <span className="text-slate-400 flex-shrink-0">•</span>
                  <span>Add descriptions to your certificates explaining what you learned</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-slate-400 flex-shrink-0">•</span>
                  <span>Include projects that demonstrate your skills</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-slate-400 flex-shrink-0">•</span>
                  <span>Share your portfolio link on LinkedIn and resumes</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-slate-400 flex-shrink-0">•</span>
                  <span>Keep your portfolio updated as you complete new courses</span>
                </li>
              </ul>
            </div>

            {/* Badges Earned */}
            <div className="bg-white rounded-xl p-6 shadow-sm border mt-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-semibold text-slate-900 flex items-center gap-2">
                  <Trophy className="w-5 h-5 text-yellow-600" />
                  Recent Badges
                </h2>
                <Link
                  href="/lms/achievements"
                  className="text-brand-blue-600 hover:text-brand-blue-700 text-sm font-medium"
                >
                  View All
                </Link>
              </div>
              {(earnedBadges ?? []).length > 0 ? (
                <div className="grid grid-cols-3 gap-3">
                  {(earnedBadges ?? []).map((badge: any) => (
                    <div key={badge.badge_id} className="rounded-lg bg-slate-50 p-3 text-center">
                      <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-brand-blue-100">
                        <Star className="h-5 w-5 text-brand-blue-600" />
                      </div>
                      <p className="text-xs text-slate-700">{badgeName[badge.badge_id] || 'Badge'}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-700">No badges earned yet. Complete lessons and quizzes to earn your first badge.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
