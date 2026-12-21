import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { ExternalCertificateUpload } from './ExternalCertificateUpload';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Upload Certificate | Student Portal' };

export default async function ExternalPathwayUploadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const { user } = await getVerifiedUser(supabase);
  if (!user) redirect('/login?redirect=/lms/dashboard');
  const { data: course } = await supabase
    .from('program_external_courses')
    .select('id,title,partner_name,credential_name,program_id')
    .eq('id', id)
    .eq('is_active', true)
    .maybeSingle();
  if (!course) notFound();
  const { data: completion } = await supabase
    .from('external_course_completions')
    .select('id,certificate_url,approved_at,completed_at')
    .eq('user_id', user.id)
    .eq('external_course_id', course.id)
    .maybeSingle();

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/lms/dashboard" className="text-sm font-semibold text-brand-blue-700 underline">
        ← Back to Dashboard
      </Link>
      <h1 className="mt-4 text-3xl font-bold text-slate-900">Upload Certificate</h1>
      <p className="mt-2 text-slate-700">
        {course.title}
        {course.partner_name ? ` · ${course.partner_name}` : ''}
        {course.credential_name ? ` · ${course.credential_name}` : ''}
      </p>
      {completion?.approved_at ? (
        <p role="status" className="mt-6 rounded-xl border border-green-200 bg-green-50 p-5 text-green-900">
          Your certificate for this course has been approved. No further upload is needed.
        </p>
      ) : (
        <>
          {completion?.certificate_url && (
            <p role="status" className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
              A certificate is already uploaded and awaiting review. Uploading again replaces it.
            </p>
          )}
          <ExternalCertificateUpload
            externalCourseId={course.id}
            programId={course.program_id}
            userId={user.id}
          />
        </>
      )}
    </main>
  );
}
