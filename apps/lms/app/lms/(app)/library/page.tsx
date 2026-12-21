import { Breadcrumbs } from '@/components/ui/Breadcrumbs';

import { Metadata } from 'next';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import {
  BookOpen,
  FileText,
  Video,
  Download,
  Search,
  Filter,
  Folder,
  File,
  ExternalLink,
  Clock,
  Star,
  Bookmark,
} from 'lucide-react';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { BookmarkToggle } from '@/components/lms/BookmarkToggle';
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  alternates: {
    canonical: 'https://www.elevateforhumanity.org/lms/library',
  },
  title: 'Learning Library | Student Portal',
  description: 'Access course materials, documents, videos, and learning resources.',
};

export default async function LibraryPage({
  searchParams,
}: {
  searchParams?: Promise<{ q?: string; type?: string; course?: string }>;
}) {
  const params = (await searchParams) ?? {};
  const query = (params.q ?? '').trim().toLowerCase();
  const typeFilter = params.type ?? '';
  const courseFilter = params.course ?? '';
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) {
    redirect('/login');
  }

  // Fetch enrollments then hydrate course details separately (no FK on course_id)
  const { data: rawLibEnrollments } = await supabase
    .from('program_enrollments')
    .select('id, status, course_id, progress_percent, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });
  const libCourseIds = [
    ...new Set((rawLibEnrollments || []).map((e: any) => e.course_id).filter(Boolean)),
  ];
  const { data: libCourses } = libCourseIds.length
    ? await supabase
        .from('courses')
        .select('id, title, description, thumbnail_url')
        .in('id', libCourseIds)
    : { data: [] };
  const libCourseMap = Object.fromEntries((libCourses || []).map((c: any) => [c.id, c]));
  const enrollments = (rawLibEnrollments || []).map((e: any) => ({
    ...e,
    courses: libCourseMap[e.course_id] ?? null,
  }));

  // Fetch library resources
  const { data: resources } = await supabase
    .from('library_resources')
    .select('id,title,description,url,type:resource_type,created_at')
    .eq('is_public', true)
    .order('created_at', { ascending: false })
    .limit(50);

  // Fetch course materials for enrolled courses
  const courseIds = enrollments?.map((e) => e.course_id) || [];
  const { data: rawCourseMaterials, error: materialsError } = await supabase
    .from('course_materials')
    .select('id, title, description, file_url, url, course_id, created_at')
    .in('course_id', courseIds.length > 0 ? courseIds : ['00000000-0000-0000-0000-000000000000'])
    .order('created_at', { ascending: false });

  if (materialsError) throw new Error('Course materials could not be loaded');
  const courseMaterials = (rawCourseMaterials ?? []).map(material => {
    const url = material.file_url || material.url || '';
    const pathname = url.split(/[?#]/)[0].toLowerCase();
    const type = /\.(mp4|webm|mov)$/.test(pathname) ? 'video'
      : /\.(pdf|docx?|pptx?|xlsx?)$/.test(pathname) ? 'document' : 'link';
    return { ...material, file_url: url, type };
  });

  // Fetch user's bookmarked resources
  const { data: bookmarks } = await supabase
    .from('resource_bookmarks')
    .select('resource_id')
    .eq('user_id', user.id);

  const bookmarkedIds = new Set(bookmarks?.map((b) => b.resource_id) || []);

  // Group materials by type
  const documents = courseMaterials?.filter((m) => m.type === 'document') || [];
  const videos = courseMaterials?.filter((m) => m.type === 'video') || [];
  const links = courseMaterials?.filter((m) => m.type === 'link') || [];

  const getFileIcon = (type: string) => {
    switch (type) {
      case 'video':
        return Video;
      case 'document':
        return FileText;
      case 'link':
        return ExternalLink;
      default:
        return File;
    }
  };

  const getFileColor = (type: string) => {
    switch (type) {
      case 'video':
        return 'bg-brand-red-100 text-brand-red-600';
      case 'document':
        return 'bg-brand-blue-100 text-brand-blue-600';
      case 'link':
        return 'bg-brand-green-100 text-brand-green-600';
      default:
        return 'bg-white text-slate-600';
    }
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const matches = (title: string, description?: string | null) =>
    !query || title.toLowerCase().includes(query) || (description ?? '').toLowerCase().includes(query);
  const visibleMaterials = (courseMaterials ?? []).filter(
    (m) =>
      matches(m.title, m.description) &&
      (!typeFilter || m.type === typeFilter) &&
      (!courseFilter || m.course_id === courseFilter),
  );
  const visibleResources = (resources ?? []).filter(
    (r: any) => matches(r.title, r.description) && (!typeFilter || r.type === typeFilter),
  );
  const hasContent = visibleMaterials.length > 0 || visibleResources.length > 0;

  return (
    <div className="min-h-screen bg-white py-8">
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs items={[{ label: 'My Programs', href: '/lms/courses' }, { label: 'Library' }]} />
      </div>
      <div className="max-w-7xl mx-auto px-4">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between mb-8">
          <div>
            <h1 className="text-3xl font-bold text-slate-900">Learning Library</h1>
            <p className="text-slate-600 mt-1">
              Access course materials, documents, and learning resources
            </p>
          </div>
        </div>

        {/* Search and Filter */}
        <form method="get" action="/lms/library" className="bg-white rounded-xl border border-slate-200 p-4 mb-8">
          <div className="flex flex-col md:flex-row gap-4">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
              <input
                type="search"
                name="q"
                defaultValue={params.q ?? ''}
                placeholder="Search library..."
                aria-label="Search library"
                className="w-full pl-10 pr-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-blue-500"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <select name="type" defaultValue={typeFilter} aria-label="Filter by type" className="px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-blue-500">
                <option value="">All Types</option>
                <option value="document">Documents</option>
                <option value="video">Videos</option>
                <option value="link">Links</option>
              </select>
              <select name="course" defaultValue={courseFilter} aria-label="Filter by course" className="px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-blue-500">
                <option value="">All Courses</option>
                {enrollments?.map((e) => (
                  <option key={e.course_id} value={e.course_id}>
                    {e.courses?.title}
                  </option>
                ))}
              </select>
              <button type="submit" className="rounded-lg bg-brand-blue-600 px-4 py-2 font-semibold text-white hover:bg-brand-blue-700">
                Search
              </button>
            </div>
          </div>
        </form>

        {hasContent ? (
          <div className="space-y-8">
            {/* Course Materials by Course */}
            {enrollments && enrollments.length > 0 && (
              <div>
                <h2 className="text-xl font-bold text-slate-900 mb-4">Course Materials</h2>
                <div className="space-y-4">
                  {enrollments.map((enrollment) => {
                    const materials = visibleMaterials.filter((m) => m.course_id === enrollment.course_id);
                    if (materials.length === 0) return null;

                    return (
                      <div
                        key={enrollment.course_id}
                        className="bg-white rounded-xl border border-slate-200 overflow-hidden"
                      >
                        <div className="p-4 border-b border-slate-200 bg-white">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-brand-blue-100 rounded-lg flex items-center justify-center">
                              <Folder className="w-5 h-5 text-brand-blue-600" />
                            </div>
                            <div>
                              <h3 className="font-bold text-slate-900">
                                {enrollment.courses?.title}
                              </h3>
                              <p className="text-sm text-slate-600">{materials.length} resources</p>
                            </div>
                          </div>
                        </div>
                        <div className="divide-y divide-slate-100">
                          {materials.map((material) => {
                            const IconComponent = getFileIcon(material.type);
                            const colorClass = getFileColor(material.type);

                            return (
                              <div
                                key={material.id}
                                className="flex items-center justify-between p-4 hover:bg-white transition"
                              >
                                <div className="flex items-center gap-4">
                                  <div
                                    className={`w-10 h-10 rounded-lg flex items-center justify-center ${colorClass}`}
                                  >
                                    <IconComponent className="w-5 h-5" />
                                  </div>
                                  <div>
                                    <p className="font-medium text-slate-900">{material.title}</p>
                                    <div className="flex items-center gap-3 text-sm text-slate-500">
                                      <span className="capitalize">{material.type}</span>
                                      <span>•</span>
                                      <span className="flex items-center gap-1">
                                        <Clock className="w-3 h-3" />
                                        {formatDate(material.created_at)}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <BookmarkToggle resourceId={material.id} initialBookmarked={bookmarkedIds.has(material.id)} />
                                  {material.file_url && (
                                    <a
                                      href={material.file_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="flex items-center gap-2 px-4 py-2 bg-brand-blue-600 text-white rounded-lg hover:bg-brand-blue-700 transition"
                                    >
                                      {material.type === 'link' ? (
                                        <>
                                          <ExternalLink className="w-4 h-4" />
                                          Open
                                        </>
                                      ) : (
                                        <>
                                          <Download className="w-4 h-4" />
                                          Download
                                        </>
                                      )}
                                    </a>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Public Resources */}
            {visibleResources.length > 0 && (
              <div>
                <h2 className="text-xl font-bold text-slate-900 mb-4">General Resources</h2>
                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {visibleResources.map((resource) => {
                    const IconComponent = getFileIcon(resource.type);
                    const colorClass = getFileColor(resource.type);

                    return (
                      <div
                        key={resource.id}
                        className="bg-white rounded-xl border border-slate-200 p-4 hover:border-brand-blue-300 hover:shadow-md transition"
                      >
                        <div className="flex items-start gap-3 mb-3">
                          <div
                            className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ${colorClass}`}
                          >
                            <IconComponent className="w-5 h-5" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <h3 className="font-bold text-slate-900 truncate">{resource.title}</h3>
                            <p className="text-sm text-slate-500 capitalize">{resource.type}</p>
                          </div>
                        </div>
                        {resource.description && (
                          <p className="text-sm text-slate-600 mb-3 line-clamp-2">
                            {resource.description}
                          </p>
                        )}
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-slate-500">
                            {formatDate(resource.created_at)}
                          </span>
                          {resource.url && (
                            <a
                              href={resource.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-brand-blue-600 hover:text-brand-blue-700 text-sm font-medium"
                            >
                              View →
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 p-16 text-center">
            <BookOpen className="w-16 h-16 text-slate-300 mx-auto mb-4" />
            <h2 className="text-xl font-bold text-slate-900 mb-2">
              {query || typeFilter || courseFilter ? 'No matching resources' : 'No Resources Yet'}
            </h2>
            <p className="text-slate-600 mb-6 max-w-md mx-auto">
              {query || typeFilter || courseFilter
                ? 'Try a different search or clear the filters.'
                : 'Course materials and resources will appear here once you enroll in courses.'}
            </p>
            <Link
              href="/lms/courses"
              className="inline-flex items-center gap-2 bg-brand-blue-600 text-white px-6 py-3 rounded-xl font-bold hover:bg-brand-blue-700 transition"
            >
              <BookOpen className="w-5 h-5" />
              Browse Courses
            </Link>
          </div>
        )}

        {/* Quick Access */}
        <div className="mt-8 bg-brand-blue-600 rounded-2xl p-6 text-white">
          <h2 className="text-xl font-bold mb-4">Quick Access</h2>
          <div className="grid sm:grid-cols-2 md:grid-cols-4 gap-4">
            <Link
              href="/lms/courses"
              className="flex items-center gap-3 p-3 bg-white/10 rounded-lg hover:bg-white/20 transition"
            >
              <BookOpen className="w-5 h-5" />
              <span>My Programs</span>
            </Link>
            <Link
              href="/lms/assignments"
              className="flex items-center gap-3 p-3 bg-white/10 rounded-lg hover:bg-white/20 transition"
            >
              <FileText className="w-5 h-5" />
              <span>Assignments</span>
            </Link>
            <Link
              href="/lms/resources"
              className="flex items-center gap-3 p-3 bg-white/10 rounded-lg hover:bg-white/20 transition"
            >
              <Folder className="w-5 h-5" />
              <span>Resources</span>
            </Link>
            <Link
              href="/lms/support"
              className="flex items-center gap-3 p-3 bg-white/10 rounded-lg hover:bg-white/20 transition"
            >
              <Star className="w-5 h-5" />
              <span>Help Center</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
