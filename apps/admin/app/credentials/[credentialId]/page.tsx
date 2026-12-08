
import { Metadata } from 'next';

import { redirect, notFound } from 'next/navigation';

import { createClient } from '@/lib/supabase/server';

import { requireAdminClient } from '@/lib/supabase/admin';

import { Breadcrumbs } from '@/components/ui/Breadcrumbs';

import CredentialForm from '../CredentialForm';
import { getVerifiedUser } from '@/lib/auth/resolve-session';


export const dynamic = 'force-dynamic';
export const revalidate = 60;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ credentialId: string }>;
}): Promise<Metadata> {
  const { credentialId } = await params;
  const db = await requireAdminClient();
  const { data } = await db
    .from('credential_registry')
    .select('name')
    .eq('id', credentialId)
    .single();
  return { robots: { index: false }, title: data ? `${data.name} | Credential Registry` : 'Edit Credential | Admin' };
}

export default async function EditCredentialPage({
  params,
}: {
  params: Promise<{ credentialId: string }>;
}) {
  const { credentialId } = await params;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  const db = await requireAdminClient();

  // Guard against null user
  if (!user) redirect('/login');

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || !['admin', 'org_admin', 'staff'].includes(profile.role))
    redirect('/unauthorized');

  const { data: credential } = await supabase
    .from('credential_registry')
    .select('*')
    .eq('id', credentialId)
    .single();

  if (!credential) notFound();

  const { data: courseLinks, error: courseLinkError } = await supabase
    .from('course_credentials').select('course_id').eq('credential_id', credentialId);
  if (courseLinkError) throw new Error('Credential course links could not load.');
  const linkedIds = (courseLinks ?? []).map(row => row.course_id);
  const { data: linkedCourses, error: linkedCoursesError } = linkedIds.length
    ? await supabase.from('lms_courses').select('id,title,course_name:title,status').in('id', linkedIds).order('title')
    : { data: [], error: null };
  if (linkedCoursesError) throw new Error('Credential courses could not load.');

  // Load programs using this credential
  const { data: programLinks } = await supabase
    .from('program_credentials')
    .select('id, is_required, program_id')
    .eq('credential_id', credentialId);

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-3xl mx-auto px-4 py-8">
        <Breadcrumbs
          items={[
            { label: 'Admin', href: '/' },
            { label: 'Credential Registry', href: '/credentials' },
            { label: credential.name },
          ]}
        />

        <h1 className="text-2xl font-bold text-slate-900 mt-6 mb-2">{credential.name}</h1>
        {credential.abbreviation && (
          <p className="text-slate-400 font-mono text-sm mb-6">{credential.abbreviation}</p>
        )}

        {/* Usage summary */}
        {((linkedCourses?.length ?? 0) > 0 || (programLinks?.length ?? 0) > 0) && (
          <div className="bg-white rounded-xl border border-slate-200 p-4 mb-6 flex gap-6 text-sm">
            <div>
              <p className="text-2xl font-bold text-slate-900">{linkedCourses?.length ?? 0}</p>
              <p className="text-xs text-slate-400">Prep courses linked</p>
            </div>
            <div>
              <p className="text-2xl font-bold text-slate-900">{programLinks?.length ?? 0}</p>
              <p className="text-xs text-slate-400">Programs using this credential</p>
            </div>
          </div>
        )}

        <CredentialForm mode="edit" initial={credential} />
      </div>
    </div>
  );
}
