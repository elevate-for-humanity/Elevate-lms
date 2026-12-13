import { isBlockedExternalTraining } from '@/lib/curriculum/external-training-policy.mjs';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { loadProgramCourseLinks } from '@/lib/admin/program-course-links';
import ProgramManagerClient from './ProgramManagerClient';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  return { robots: { index: false }, title: `Manage Program · ${code} | Admin` };
}

export default async function ManageProgramPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  await requireRole(['admin', 'super_admin', 'org_admin', 'staff']);
  const supabase = await requireAdminClient();

  const { data: byCode } = await supabase.from('programs').select('id,title,code,slug').eq('code', code).maybeSingle();
  const { data: bySlug } = byCode ? { data: null } : await supabase.from('programs').select('id,title,code,slug').eq('slug', code).maybeSingle();
  const { data: byId } = byCode || bySlug
    ? { data: null }
    : await supabase.from('programs').select('id,title,code,slug').eq('id', code).maybeSingle();
  const program = byCode ?? bySlug ?? byId;

  if (!program?.id) {
    return <div className="p-8"><h1 className="text-2xl font-bold text-slate-900">Program not found</h1><p className="mt-2 text-slate-500">No program with ID, code, or slug &quot;{code}&quot;</p><Link href="/programs" className="mt-4 inline-block text-brand-blue-600 hover:underline">← Back to programs</Link></div>;
  }

  const programCode = program.code || program.slug || code;
  const [internalLinks, externalItemsResult, availableCoursesResult] = await Promise.all([
    loadProgramCourseLinks(supabase, program.id).catch(() => null),
    supabase.from('program_external_courses').select('*').eq('program_id', program.id).eq('is_active', true).order('sort_order'),
    supabase.from('courses').select('id,title,course_name,status,category').in('status', ['published', 'draft']).order('title'),
  ]);

  return (
    <main className="min-h-screen bg-white">
      <div className="mx-auto max-w-4xl px-4 py-8">
        <Breadcrumbs items={[{ label: 'Admin', href: '/' }, { label: 'Programs', href: '/programs' }, { label: program.title, href: `/programs/${programCode}/dashboard` }, { label: 'Manage Training' }]} />
        <div className="mb-8 mt-6"><h1 className="text-2xl font-bold text-slate-900">{program.title}</h1><p className="mt-1 text-slate-500">Manage internal LMS courses and external partner training for this program.</p></div>
        {internalLinks === null || externalItemsResult.error || availableCoursesResult.error ? (
          <p role="alert">Program training could not be loaded. Refresh to try again.</p>
        ) : (
        <ProgramManagerClient
          programId={program.id}
          programCode={programCode}
          programTitle={program.title}
          initialInternalLinks={internalLinks}
          initialExternalItems={(externalItemsResult.data ?? []).filter(course => !isBlockedExternalTraining(course)) as any}
          availableCourses={(availableCoursesResult.data ?? []) as any}
        />
        )}
      </div>
    </main>
  );
}
