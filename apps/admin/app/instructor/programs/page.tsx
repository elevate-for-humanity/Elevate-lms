import { IMAGE_LOADING_BLUR } from '@/lib/ui/blur-placeholder';
import Image from 'next/image';
import { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { BookOpen, Users, Clock } from 'lucide-react';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const metadata: Metadata = {
  title: 'My Programs | Instructor Portal',
  description: 'View and manage your assigned programs.',
};

export const dynamic = 'force-dynamic';

export default async function InstructorProgramsPage() {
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
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !['instructor', 'admin'].includes(profile.role)) {
    redirect('/');
  }

  // Get programs assigned to this instructor (or all active if admin)
  const { data: rawPrograms } = await supabase
    .from('programs')
    .select('*')
    .eq('is_active', true)
    .order('name');

  // Attach real enrollment counts from program_enrollments
  const programs = await Promise.all(
    (rawPrograms || []).map(async (p: any) => {
      const { count } = await supabase
        .from('program_enrollments')
        .select('*', { count: 'exact', head: true })
        .eq('program_id', p.id)
        .in('status', ['active', 'enrolled', 'completed']);
      return { ...p, enrollmentCount: count || 0 };
    }),
  );

  return (
    <div className="min-h-screen bg-white">
      {/* Hero Image */}
      <section className="relative h-[160px] sm:h-[220px] md:h-[280px] overflow-hidden">
        <Image placeholder="blur" blurDataURL={IMAGE_LOADING_BLUR}
          src="/images/pages/instructor-page-11.webp"
          alt="Instructor portal"
          fill
          sizes="100vw"
          className="object-cover"
          priority
        />
      </section>
      <div className="bg-white border-b">
        <div className="max-w-7xl mx-auto px-4 py-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">My Programs</h1>
              <p className="text-slate-700">Programs you are assigned to teach</p>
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

      <div className="max-w-7xl mx-auto px-4 py-8">
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          {programs && programs.length > 0 ? (
            programs.map((program: any) => (
              <div
                key={program.id}
                className="bg-white rounded-lg shadow-sm border overflow-hidden"
              >
                <div className="p-6">
                  <div className="flex items-start gap-3 mb-4">
                    <div className="w-12 h-12 bg-brand-blue-100 rounded-lg flex items-center justify-center">
                      <BookOpen className="w-6 h-6 text-brand-blue-600" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-slate-900">
                        {program.title || program.name}
                      </h3>
                      <p className="text-sm text-slate-700">
                        {program.credential || 'Certificate'}
                      </p>
                    </div>
                  </div>

                  <p className="text-sm text-slate-700 mb-4 line-clamp-2">
                    {program.description || 'No description available.'}
                  </p>

                  <div className="flex items-center gap-4 text-sm text-slate-700 mb-4">
                    <span className="flex items-center gap-1">
                      <Clock className="w-4 h-4" />
                      {program.duration || 'Varies'}
                    </span>
                    <span className="flex items-center gap-1">
                      <Users className="w-4 h-4" />
                      {program.enrollmentCount} enrolled
                    </span>
                  </div>

                  <Link
                    href={`/instructor/programs/${program.id}`}
                    className="block w-full text-center px-4 py-2 bg-brand-blue-600 text-white rounded-lg hover:bg-brand-blue-700 transition"
                  >
                    View Program
                  </Link>
                </div>
              </div>
            ))
          ) : (
            <div className="col-span-full bg-white rounded-lg shadow-sm border p-12 text-center">
              <BookOpen className="w-16 h-16 text-slate-700 mx-auto mb-4" />
              <h3 className="text-xl font-semibold text-slate-900 mb-2">No Programs Assigned</h3>
              <p className="text-slate-700">Contact an administrator to be assigned to programs.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
