import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAdminClient } from '@/lib/supabase/admin';
import { requireRole } from '@/lib/auth/require-role';
import { assertAdminDataAvailable, getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Assigned admissions | Staff Portal' };

const path = '/staff-portal/admissions';
const pageSize = 25;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export default async function StaffAdmissionsPage({ searchParams }: {
  searchParams: Promise<{ application?: string; enrollment?: string; page?: string }>;
}) {
  const auth = await requireRole(['staff']);
  const tenant = auth.profile.tenant_id;
  if (!tenant) notFound();
  const { application: selected, enrollment: requestedEnrollment, page = '1' } = await searchParams;
  const pageNumber = Number(page);
  if ((requestedEnrollment !== undefined && (!selected || !uuid.test(requestedEnrollment))) ||
      (selected !== undefined && !uuid.test(selected)) || !/^\d+$/.test(page) ||
      !Number.isSafeInteger(pageNumber * pageSize) || pageNumber < 1) notFound();

  const db = await getAuthorizedAdminDataClient(auth);
  // Application assignments remain independent when one learner applies to multiple programs.
  // Scope the roster with the staff session and tenant before reading any CRM metadata.
  let query = db.from('applications')
    .select('id,status,user_id,enrollment_id,revoked_at,duplicate_of_application_id,full_name,program_id,program:programs!applications_program_id_fkey!inner(title,tenant_id)')
    .eq('advisor_assigned', auth.user.id).eq('program.tenant_id', tenant);
  if (selected) query = query.eq('id', selected);
  const offset = selected ? 0 : (pageNumber - 1) * pageSize;
  const result = await query.order('id').range(offset, selected ? 0 : offset + pageSize)
    .returns<{ id: string; status: string; user_id: string | null; enrollment_id: string | null;
      revoked_at: string | null; duplicate_of_application_id: string | null; full_name: string | null;
      program_id: string; program: { title: string; tenant_id: string } }[]>();
  assertAdminDataAvailable([result], 'Assigned admissions');
  const rows = result.data ?? [];
  const application = selected ? rows[0] : null;
  if (selected && !application) notFound();

  let lead: { stage: string; status: string; profile_id: string | null; enrollment_id: string | null } | null = null;
  let enrollment: { id: string; status: string } | null = null;
  if (application) {
    const crm = await requireAdminClient();
    const related = await crm.from('crm_leads').select('stage,status,profile_id,enrollment_id')
      .eq('application_id', application.id).eq('owner_user_id', auth.user.id).maybeSingle();
    assertAdminDataAvailable([related], 'Assigned admissions CRM');
    lead = related.data;
  }
  if (lead?.enrollment_id && application?.enrollment_id === lead.enrollment_id &&
      !application.revoked_at && !application.duplicate_of_application_id &&
      ['approved', 'enrolled'].includes(application.status) && application.user_id === lead.profile_id && application.user_id) {
    const record = await db.from('program_enrollments').select('id,status,user_id,student_id,enrollment_state,revoked_at,cancelled_at')
      .eq('id', lead.enrollment_id).eq('tenant_id', tenant).eq('program_id', application.program_id)
      .maybeSingle();
    assertAdminDataAvailable([record], 'Assigned enrollment');
    const row = record.data;
    const identities = [row?.user_id, row?.student_id].filter(Boolean);
    if (row && identities.length && identities.every(id => id === application.user_id) &&
        !row.revoked_at && !row.cancelled_at &&
        ['active', 'enrolled', 'paused', 'completed', 'graduated'].includes(row.status) &&
        !['withdrawn', 'cancelled', 'revoked', 'refunded'].includes(row.enrollment_state ?? '')) {
      enrollment = row;
    }
  }

  if (requestedEnrollment && enrollment?.id !== requestedEnrollment) notFound();
  if (requestedEnrollment && enrollment && application) {
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-6">
        <Link href={path + '?application=' + selected} className="underline">Back to assigned application</Link>
        <h1 className="text-2xl font-bold">Linked enrollment</h1>
        <p>{application.full_name || 'Applicant'} · {application.program.title}</p>
        <p>Enrollment status: {enrollment.status}</p>
        <p>Enrollment reference: {enrollment.id}</p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      <Link href={selected ? path : '/staff-portal/dashboard'} className="underline">
        {selected ? 'All assigned admissions' : 'Staff dashboard'}
      </Link>
      <h1 className="text-2xl font-bold">{selected ? 'Assigned application' : 'Assigned admissions'}</h1>
      {selected && application ? (
        <section className="space-y-3" aria-label="Admission and enrollment">
          <h2 className="text-xl font-semibold">{application.full_name || 'Applicant'}</h2>
          <p>Program: {application.program.title}</p>
          <p>Application status: {application.status}</p>
          <p>Admissions CRM: {lead ? lead.stage + ' · ' + lead.status : 'No linked admissions lead'}</p>
          <p>Linked enrollment: {enrollment?.status ?? 'No verified enrollment available'}</p>
          {enrollment && (
            <Link href={path + '?application=' + application.id + '&enrollment=' + enrollment.id} className="underline">
              Open linked enrollment
            </Link>
          )}
        </section>
      ) : (
        <>
          {rows.length ? (
            <ul className="space-y-3">
              {rows.slice(0, pageSize).map(row => (
                <li key={row.id}>
                  <Link href={path + '?application=' + row.id} className="underline">
                    {row.full_name || 'Applicant'} · {row.program.title}
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p>No assigned admissions on this page.</p>}
          <nav aria-label="Assigned admissions pages" className="flex gap-4">
            {pageNumber > 1 && <Link href={path + '?page=' + (pageNumber - 1)}>Previous</Link>}
            {rows.length > pageSize && <Link href={path + '?page=' + (pageNumber + 1)}>Next</Link>}
          </nav>
        </>
      )}
    </main>
  );
}
