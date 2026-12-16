import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Learner Portfolio | Elevate for Humanity', robots: { index: false, follow: false } };

// Public read of a learner-shared portfolio. The unguessable token is the
// credential; revoked/expired shares 404.
export default async function SharedPortfolioPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) notFound();
  const db = await requireAdminClient();
  const { data: share } = await db
    .from('portfolio_shares')
    .select('user_id,expires_at,revoked_at')
    .eq('token', token)
    .maybeSingle();
  if (!share || share.revoked_at || (share.expires_at && new Date(share.expires_at) < new Date())) notFound();

  const [{ data: profile }, { data: certificates }, { data: projects }, { data: completed }] = await Promise.all([
    db.from('profiles').select('full_name').eq('id', share.user_id).maybeSingle(),
    db.from('certificates').select('id,title,course_title,program_name,issued_by,issued_at,issued_date,certificate_number').eq('user_id', share.user_id).order('issued_date', { ascending: false }),
    db.from('portfolio_projects').select('id,title,description,project_url,created_at').eq('user_id', share.user_id).order('created_at', { ascending: false }),
    db.from('program_enrollments').select('id,course_id,completed_at').eq('user_id', share.user_id).eq('status', 'completed').order('completed_at', { ascending: false }),
  ]);
  const courseIds = [...new Set((completed ?? []).map((e: any) => e.course_id).filter(Boolean))];
  const { data: courses } = courseIds.length
    ? await db.from('courses').select('id,title').in('id', courseIds)
    : { data: [] };
  const courseMap = Object.fromEntries((courses ?? []).map((c: any) => [c.id, c.title]));

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <p className="text-xs font-black uppercase tracking-[0.2em] text-brand-blue-700">Elevate for Humanity</p>
      <h1 className="mt-2 text-3xl font-black text-slate-950">{profile?.full_name || 'Learner'} — Portfolio</h1>

      <section className="mt-8">
        <h2 className="text-xl font-bold text-slate-900">Certificates &amp; Credentials</h2>
        {(certificates ?? []).length ? (
          <ul className="mt-3 divide-y rounded-xl border border-slate-200 bg-white">
            {(certificates ?? []).map((cert: any) => (
              <li key={cert.id} className="p-5">
                <p className="font-semibold text-slate-900">{cert.title || cert.course_title || cert.program_name || 'Certificate'}</p>
                <p className="text-sm text-slate-600">
                  {[cert.issued_by, cert.certificate_number ? `ID: ${cert.certificate_number}` : null,
                    (cert.issued_at || cert.issued_date) ? `Issued ${new Date(cert.issued_at || cert.issued_date).toLocaleDateString('en-US')}` : null]
                    .filter(Boolean).join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-slate-600">No certificates shared yet.</p>}
      </section>

      <section className="mt-8">
        <h2 className="text-xl font-bold text-slate-900">Completed Courses</h2>
        {(completed ?? []).length ? (
          <ul className="mt-3 divide-y rounded-xl border border-slate-200 bg-white">
            {(completed ?? []).map((e: any) => (
              <li key={e.id} className="p-5">
                <p className="font-semibold text-slate-900">{courseMap[e.course_id] || 'Course'}</p>
                {e.completed_at && <p className="text-sm text-slate-600">Completed {new Date(e.completed_at).toLocaleDateString('en-US')}</p>}
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-slate-600">No completed courses shared yet.</p>}
      </section>

      <section className="mt-8">
        <h2 className="text-xl font-bold text-slate-900">Projects</h2>
        {(projects ?? []).length ? (
          <ul className="mt-3 space-y-3">
            {(projects ?? []).map((project: any) => (
              <li key={project.id} className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="font-semibold text-slate-900">{project.title}</p>
                {project.description && <p className="mt-1 text-sm text-slate-700">{project.description}</p>}
                {project.project_url && (
                  <a href={project.project_url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm font-semibold text-brand-blue-700 underline">
                    View project
                  </a>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-slate-600">No projects shared yet.</p>}
      </section>

      <p className="mt-10 text-sm text-slate-500">
        Shared by the learner through Elevate for Humanity. <Link href="/lms/support" className="underline">Contact Elevate</Link> to verify a credential.
      </p>
    </main>
  );
}
