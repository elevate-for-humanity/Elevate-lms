import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import Link from 'next/link';
import { FileText, Download, Clock, BookOpen } from 'lucide-react';
import { requireAdminClient } from '@/lib/supabase/admin';
import { loadCourseSyllabus } from '@/lib/lms/course-syllabus';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Course Syllabi | Elevate for Humanity',
  description: 'View and download course syllabi generated from the live course structure.',
};

export default async function SyllabiPage() {
  const db = await requireAdminClient();
  const { data: courses } = await db
    .from('courses')
    .select('id,title,slug,duration_hours,updated_at')
    .eq('status', 'published')
    .order('title')
    .limit(60);
  const syllabi = (
    await Promise.all((courses ?? []).map((course: any) => loadCourseSyllabus(db, course.id)))
  ).filter((s): s is NonNullable<typeof s> => Boolean(s && s.lessonCount > 0));

  return (
    <div className="min-h-screen bg-white">
      <Breadcrumbs items={[{ label: 'Resources', href: '/lms/resources' }, { label: 'Syllabi' }]} />
      <section className="bg-gradient-to-br from-brand-blue-700 to-brand-blue-900 py-12 text-white">
        <div className="mx-auto max-w-7xl px-4">
          <div className="mb-4 flex items-center gap-4">
            <FileText className="h-10 w-10" />
            <h1 className="text-3xl font-bold">Course Syllabi</h1>
          </div>
          <p className="max-w-2xl text-blue-100">
            Syllabi are generated from each published course&apos;s live modules and lessons, so what
            you download always matches what is taught.
          </p>
        </div>
      </section>

      <section className="py-12">
        <div className="mx-auto max-w-4xl space-y-4 px-4">
          {syllabi.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-700">
              No published course syllabi are available yet. Browse programs to see what is open for enrollment.
              <div className="mt-4">
                <Link href="/lms/programs" className="font-semibold text-brand-blue-700 underline">Browse Programs</Link>
              </div>
            </div>
          )}
          {syllabi.map((syllabus) => (
            <article key={syllabus.course.id} className="rounded-xl border border-slate-200 bg-white p-6 transition-all hover:shadow-md">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-brand-blue-100">
                    <BookOpen className="h-6 w-6 text-brand-blue-600" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">{syllabus.course.title}</h2>
                    {syllabus.course.updated_at && (
                      <p className="mt-1 text-sm text-slate-500">
                        Updated {new Date(syllabus.course.updated_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-4 text-sm text-slate-600">
                      <span className="flex items-center gap-1"><BookOpen className="h-4 w-4" /> {syllabus.modules.length} modules · {syllabus.lessonCount} lessons</span>
                      {(syllabus.course.duration_hours || syllabus.totalMinutes > 0) && (
                        <span className="flex items-center gap-1">
                          <Clock className="h-4 w-4" />
                          {syllabus.course.duration_hours
                            ? `${syllabus.course.duration_hours} program hours`
                            : `${Math.round(syllabus.totalMinutes / 60)} lesson hours`}
                        </span>
                      )}
                    </div>
                    <details className="mt-3">
                      <summary className="cursor-pointer text-sm font-medium text-brand-blue-700">View modules</summary>
                      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-700">
                        {syllabus.modules.map((module) => (
                          <li key={module.id}>{module.title} ({module.lessons.length} lessons)</li>
                        ))}
                      </ol>
                    </details>
                  </div>
                </div>
                <a
                  href={`/api/syllabi/${syllabus.course.id}`}
                  className="flex items-center gap-2 rounded-lg bg-slate-100 px-4 py-2 font-medium text-slate-700 transition-colors hover:bg-slate-200"
                >
                  <Download className="h-4 w-4" /> Download Syllabus
                </a>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="bg-slate-50 py-12">
        <div className="mx-auto max-w-4xl px-4 text-center">
          <h2 className="mb-4 text-xl font-bold text-slate-900">Need More Information?</h2>
          <p className="mb-6 text-slate-600">
            Contact our admissions team for detailed curriculum information or to schedule a program preview.
          </p>
          <Link href="https://www.elevateforhumanity.org/contact" className="inline-block rounded-lg bg-brand-blue-600 px-6 py-3 font-semibold text-white hover:bg-brand-blue-700">
            Contact Admissions
          </Link>
        </div>
      </section>
    </div>
  );
}
