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
  // Leads carry no tenant ID. Require an assigned CRM owner and an application
  // whose actual program belongs to the authenticated staff member's tenant.
  // Authenticated sessions cannot SELECT crm_leads. Use a narrow server read
  // for the CRM relationship only. Every displayed application and enrollment
  // is independently read through the authorized session and its RLS policies.
  const crm = await requireAdminClient();
  let query = crm.from('crm_leads').select(
    'id,stage,status,application_id,enrollment_id,profile_id,application:applications!crm_leads_application_id_fkey!inner(program:programs!applications_program_id_fkey!inner(tenant_id))',
  ).eq('owner_user_id', auth.user.id).eq('application.program.tenant_id', tenant);
  if (selected) query = query.eq('application_id', selected);
  const offset = selected ? 0 : (pageNumber - 1) * pageSize;
  const result = await query.order('id').range(offset, selected ? 1 : offset + pageSize);
  assertAdminDataAvailable([result], 'Assigned admissions');
  const leads = result.data ?? [];
  if (selected && leads.length !== 1) notFound();
  const visible = leads.length ? await db.from('applications')
    .select('id,status,user_id,enrollment_id,full_name,program_id,program:programs!applications_program_id_fkey!inner(title,tenant_id)')
    .in('id', leads.map(lead => lead.application_id)).eq('program.tenant_id', tenant)
    .returns<{ id: string; status: string; user_id: string | null; enrollment_id: string | null;
      full_name: string | null; program_id: string; program: { title: string; tenant_id: string } }[]>()
    : { data: [], error: null };
  assertAdminDataAvailable([visible], 'Assigned applications');
  const applications = new Map(visible.data.map(application => [application.id, application] as const));
  const rows = leads.slice(0, pageSize).flatMap(lead => {
    const application = applications.get(lead.application_id);
    return application ? [{ ...lead, application }] : [];
  });
  if (selected && rows.length !== 1) notFound();

  const lead = selected ? rows[0] : null;
  const application = lead?.application;
  let enrollment: { id: string; status: string } | null = null;
  if (lead?.enrollment_id && application?.enrollment_id === lead.enrollment_id &&
      application.user_id && application.user_id === lead.profile_id) {
    const record = await db.from('program_enrollments').select('id,status,user_id,student_id')
      .eq('id', lead.enrollment_id).eq('tenant_id', tenant).eq('program_id', application.program_id)
      .maybeSingle();
    assertAdminDataAvailable([record], 'Assigned enrollment');
    const identities = [record.data?.user_id, record.data?.student_id].filter(Boolean);
    if (record.data && identities.length && identities.every(id => id === application.user_id))
      enrollment = record.data;
  }

  if (requestedEnrollment && enrollment?.id !== requestedEnrollment) notFound();
  if (requestedEnrollment) {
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
      {selected && lead && application ? (
        <section className="space-y-3" aria-label="Admission and enrollment">
          <h2 className="text-xl font-semibold">{application.full_name || 'Applicant'}</h2>
          <p>Program: {application.program.title}</p>
          <p>Application status: {application.status}</p>
          <p>Admissions CRM: {lead.stage} · {lead.status}</p>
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
              {rows.map(row => (
                <li key={row.id}>
                  <Link href={path + '?application=' + row.application.id} className="underline">
                    {row.application.full_name || 'Applicant'} · {row.application.program.title}
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p>No assigned admissions on this page.</p>}
          <nav aria-label="Assigned admissions pages" className="flex gap-4">
            {pageNumber > 1 && <Link href={path + '?page=' + (pageNumber - 1)}>Previous</Link>}
            {leads.length > pageSize && <Link href={path + '?page=' + (pageNumber + 1)}>Next</Link>}
          </nav>
        </>
      )}
    </main>
  );
}
