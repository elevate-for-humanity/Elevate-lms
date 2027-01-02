import { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { BookOpen, Clock, Award, ArrowRight } from 'lucide-react';
import { requireRole } from '@/lib/auth/require-role';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

type ProgramPageProps = {
  params: Promise<{ program: string }>;
};

export async function generateMetadata({ params }: ProgramPageProps): Promise<Metadata> {
  const { program } = await params;
  const name = program
    .split('-')
    .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return { title: `${name} | Elevate For Humanity` };
}

export default async function ProgramIndexPage({ params }: ProgramPageProps) {
  await requireRole([
    'student',
    'learner',
    'admin',
    'super_admin',
    'staff',
    'instructor',
    'program_holder',
  ]);

  const supabase = await createClient();
  const { program: slug } = await params;

  const { data: program } = await supabase
    .from('programs')
    .select('id, title, slug, description, estimated_weeks, estimated_hours, credential_name, credential_type')
    .eq('slug', slug)
    .single();

  if (!program) notFound();

  const { data: courses } = await supabase
    .from('lms_courses')
    .select('id, title, description, duration_hours, total_lessons, certificate_enabled')
    .eq('program_id', program.id)
    .eq('status', 'published')
    .order('title', { ascending: true });

  const courseList = courses || [];

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-6xl mx-auto px-4 py-10">
        <p className="text-sm text-slate-500 mb-2">
          <Link href="/programs" className="text-brand-blue-600 hover:underline">Programs</Link>
          <span className="mx-2">/</span>
          <span className="text-slate-700">{program.title}</span>
        </p>
        <h1 className="text-3xl font-bold text-slate-900">{program.title}</h1>
        {program.description && (
          <p className="mt-3 text-slate-600 max-w-3xl">{program.description}</p>
        )}
        <div className="mt-4 flex flex-wrap gap-4 text-sm text-slate-600">
          {program.estimated_weeks != null && (
            <span className="inline-flex items-center gap-1.5"><Clock className="w-4 h-4" /> {program.estimated_weeks} weeks</span>
          )}
          {program.estimated_hours != null && (
            <span className="inline-flex items-center gap-1.5"><BookOpen className="w-4 h-4" /> {program.estimated_hours} hours</span>
          )}
          {program.credential_name && (
            <span className="inline-flex items-center gap-1.5"><Award className="w-4 h-4" /> {program.credential_name}</span>
          )}
        </div>

        <div className="mt-8 flex items-center justify-between">
          <h2 className="text-xl font-semibold text-slate-900">Courses in this program</h2>
          <Link
            href={`/programs/${program.slug}/courses`}
            className="inline-flex items-center gap-1 text-sm font-semibold text-brand-blue-600 hover:text-brand-blue-700"
          >
            View all courses <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {courseList.length === 0 ? (
          <p className="mt-6 text-slate-500">No published courses are available in this program yet.</p>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {courseList.map((course) => (
              <Link
                key={course.id}
                href={`/lms/courses/${course.id}`}
                className="block bg-white border border-slate-200 rounded-xl p-5 hover:shadow-md transition-shadow"
              >
                <h3 className="font-semibold text-slate-900">{course.title}</h3>
                {course.description && (
                  <p className="mt-2 text-sm text-slate-600 line-clamp-3">{course.description}</p>
                )}
                <div className="mt-3 flex gap-4 text-xs text-slate-500">
                  {course.duration_hours != null && <span>{course.duration_hours} hrs</span>}
                  {course.total_lessons != null && <span>{course.total_lessons} lessons</span>}
                  {course.certificate_enabled && <span>Certificate</span>}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
