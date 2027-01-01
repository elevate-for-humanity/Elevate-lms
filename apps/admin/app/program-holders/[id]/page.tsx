import { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { Building2, Mail, Phone, ShieldCheck, Users, BookOpen, ArrowLeft, DollarSign } from 'lucide-react';
import { ACHIEVE_HOLDER_ID } from '@/lib/program-holder/achieve-holder';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { BUSINESS_REGISTRATION_GUIDANCE, programHolderDocumentStatus, programHolderRequirementStatus } from '@/lib/program-holder/document-requirements';
import { PROGRAM_HOLDER_STUDENT_MEDIA_DOCUMENTS, requiredProgramHolderDocuments } from '@/lib/program-holder/onboarding-readiness';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { ProgramHolderBankingReview } from './ProgramHolderBankingReview';
import { ProgramHolderAdminDocumentUpload } from './ProgramHolderAdminDocumentUpload';
import { OpenPortalPreviewButton } from '@/components/admin/OpenPortalPreviewButton';
import { AssignApplicantsPanel } from './AssignApplicantsPanel';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Program Holder | Admin',
  robots: { index: false, follow: false },
};

export default async function ProgramHolderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ success?: string; error?: string }>;
}) {
  const { profile } = await requireRole(['admin', 'staff']);
  const { id } = await params;
  const messages = await searchParams;
  const db = await requireAdminClient();

  const { data: holder, error } = await db
    .from('program_holders')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error || !holder) notFound();

  const { data: assignments, error: assignmentsError } = await db
    .from('program_holder_programs')
    .select('id, program_id, role_in_program, is_primary, status, created_at')
    .eq('program_holder_id', id)
    .order('created_at', { ascending: false });

  const programIds = (assignments ?? []).map((row: any) => row.program_id).filter(Boolean);
  const { data: programs, error: programsError } = programIds.length
    ? await db.from('programs').select('id, title, name, slug').in('id', programIds)
    : { data: [], error: null };
  const programById = new Map((programs ?? []).map((program: any) => [program.id, program]));

  const { data: roster, error: rosterError } = await db
    .from('program_enrollments')
    .select(
      'id,user_id,full_name,email,status,enrollment_state,program_id,enrolled_at,progress_percent,at_risk,training_start_date,training_end_date,expected_end_date,completion_date,completed_at,total_hours_completed,lms_completed,practical_skills_verified,certificate_issued_at',
    )
    .eq('program_holder_id', id)
    .order('enrolled_at', { ascending: false });
  const learners = roster ?? [];
  const { data: documents, error: documentsError } = await db
    .from('program_holder_documents')
    .select('id,document_type,file_name,status,approved,created_at')
    .eq('user_id', holder.user_id)
    .order('created_at', { ascending: false });
  // Funding & payouts: the holder's payout schedules are its invoices in
  // substance (half up front / half on completion from the signed agreement).
  // This page carried no funding section at all — the Dec 30 signed-in walk
  // found no invoice view on the holder detail and /invoices 404'd. The
  // schedule read mirrors lib/program-holder/workspace.ts (same table, same
  // columns) so Admin and the holder portal can never disagree.
  const { data: payoutSchedules, error: payoutSchedulesError } = await db
    .from('payout_schedules')
    .select('id,enrollment_id,program_id,total_payout_cents,increment_1_cents,increment_2_cents,increment_1_status,increment_2_status,created_at')
    .eq('program_holder_id', id)
    .order('created_at', { ascending: false })
    .limit(100);
  const { data: payoutAccount } = holder.user_id
    ? await db
        .from('program_holder_payouts')
        .select('payout_provider,payouts_enabled,transfers_enabled,verification_status,quickbooks_sync_status')
        .eq('user_id', holder.user_id)
        .maybeSingle()
    : { data: null };
  const learnerNameByEnrollment = new Map(
    learners.map((learner: any) => [learner.id, learner.full_name || learner.email || 'Learner']),
  );
  const formatMoney = (cents: unknown) =>
    `$${(Number(cents ?? 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const formatPayoutStatus = (value: unknown) => String(value ?? 'pending').replaceAll('_', ' ');
  const isHvac = (assignments ?? []).some(
    (assignment) => assignment.status === 'active' && programById.get(assignment.program_id)?.slug === 'hvac-technician',
  );
  const requirements = requiredProgramHolderDocuments(isHvac, holder.features ?? {});
  const documentLabels = new Map<string, string>(
    [...requirements, ...PROGRAM_HOLDER_STUDENT_MEDIA_DOCUMENTS].map(({ type, label }) => [type, label]),
  );
  const { data: trainingLogs } = await db
    .from('hour_entries')
    .select('id,user_id,work_date,hours_claimed,category,notes,approval_status,status,created_at')
    .eq('program_holder_id', id)
    .order('work_date', { ascending: false })
    .limit(100);
  const { data: applicantNotes } = await db
    .from('program_holder_students')
    .select('id,applicant_name,applicant_email,call_notes,call_date,call_outcome,updated_at')
    .eq('program_holder_id', id)
    .not('call_notes', 'is', null)
    .order('updated_at', { ascending: false })
    .limit(50);
  const { count: assignedApplicantsCount } = await db
    .from('program_holder_students')
    .select('id', { count: 'exact', head: true })
    .eq('program_holder_id', id)
    .in('status', ['applied', 'applicant', 'pending']);
  const learnerByUserId = new Map(learners.map((learner: any) => [learner.user_id, learner]));

  const canDecide = ['admin', 'super_admin'].includes(String(profile.role ?? ''));

  async function updateStatus(formData: FormData) {
    'use server';
    const { user: actor, profile: actorProfile } = await requireRole(['admin']);
    const nextStatus = String(formData.get('status') ?? '');
    const allowedStatuses = ['pending', 'approved_pending_mou', 'approved', 'active', 'inactive', 'suspended', 'rejected'];
    if (!allowedStatuses.includes(nextStatus))
      redirect(`/program-holders/${id}?error=Invalid+status`);
    if (!['admin', 'super_admin'].includes(String(actorProfile.role ?? '')))
      redirect('/unauthorized');

    const adminDb = await requireAdminClient();
    const { error: updateError } = await adminDb
      .from('program_holders')
      .update({
        status: nextStatus,
        updated_at: new Date().toISOString(),
        ...(['approved', 'active'].includes(nextStatus) && !holder.approved_at
          ? { approved_at: new Date().toISOString() }
          : {}),
      })
      .eq('id', id);
    if (updateError) redirect(`/program-holders/${id}?error=Status+update+failed`);

    await adminDb.from('admin_audit_events').insert({
      action: `program_holder.${nextStatus}`,
      actor_user_id: actor.id,
      target_type: 'program_holder',
      target_id: id,
      metadata: { previous_status: holder.status },
    });
    redirect(`/program-holders/${id}?success=Status+updated`);
  }

  const displayName =
    holder.organization_name || holder.name || holder.contact_name || 'Program Holder';

  return (
    <main className="min-h-screen bg-slate-50">
      <section className="relative overflow-hidden bg-gradient-to-r from-indigo-700 via-violet-700 to-fuchsia-700 px-6 py-8 text-white">
        <div className="mx-auto max-w-6xl">
          <Breadcrumbs
            dark
            items={[
              { label: 'Admin', href: '/dashboard' },
              { label: 'Program Holders', href: '/program-holders' },
              { label: displayName },
            ]}
          />
          <Link
            href="/program-holders"
            className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-white/90 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to program holders
          </Link>
          <div className="mt-5 flex flex-wrap items-end justify-between gap-5">
            <div>
              <div className="flex items-center gap-2 text-sm font-black uppercase tracking-widest text-violet-100">
                <Building2 className="h-5 w-5" />
                Partner administration
              </div>
              <h1 className="mt-2 text-3xl font-black">{displayName}</h1>
              <p className="mt-2 max-w-2xl text-sm font-medium text-violet-50">
                Review organization access, assigned programs, and the current approval state from
                one workspace.
              </p>
            </div>
            <div className="flex flex-col items-end gap-3">
              <span className="rounded-full bg-white/15 px-4 py-2 text-sm font-black uppercase tracking-wide">
                {holder.status || 'pending'}
              </span>
              {holder.user_id ? (
                <OpenPortalPreviewButton
                  targetUserId={holder.user_id}
                  label="Open Program Holder Portal"
                  reason={`Admin review of Program Holder ${id}`}
                />
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl space-y-6 px-6 py-7">
        {messages.error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-800">
            {messages.error}
          </div>
        )}
        {id === ACHIEVE_HOLDER_ID && canDecide && (
          <Link href={`/program-holders/${id}/cna-agreements`} className="inline-block rounded-lg border bg-white px-4 py-2 font-bold text-blue-800">
            Publish Achieve CNA agreements
          </Link>
        )}
        <Link href={`/program-holders/${id}/countersign-mou`} className="ml-3 inline-block rounded-lg border bg-white px-4 py-2 font-bold text-blue-800">
          Countersign MOU
        </Link>
        {messages.success && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold text-emerald-800">
            {messages.success}
          </div>
        )}

        <section className="grid gap-4 md:grid-cols-5">
          {[
            ['Organization', displayName, Building2],
            ['Programs', String(assignments?.length ?? 0), BookOpen],
            ['Learners', String(learners.length), Users],
            ['Contact email', holder.contact_email || 'Not provided', Mail],
            ['Contact phone', holder.contact_phone || 'Not provided', Phone],
          ].map(([label, value, Icon]) => {
            const CardIcon = Icon as typeof Building2;
            return (
              <div
                key={String(label)}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <CardIcon className="h-5 w-5 text-violet-700" />
                <div className="mt-3 text-xs font-black uppercase tracking-wide text-slate-500">
                  {String(label)}
                </div>
                <div className="mt-1 break-words text-sm font-black text-slate-950">
                  {String(value)}
                </div>
              </div>
            );
          })}
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-6 py-4">
            <h2 className="text-lg font-black text-slate-950">
              Student progress and training hours
            </h2>
            <p className="mt-1 text-sm font-medium text-slate-600">
              Daily and weekly logs submitted by this Program Holder for Admin review.
            </p>
          </div>
          {trainingLogs?.length ? (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50 text-xs font-black uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-5 py-3">Date</th>
                    <th className="px-5 py-3">Student</th>
                    <th className="px-5 py-3">Type</th>
                    <th className="px-5 py-3">Hours</th>
                    <th className="px-5 py-3">Work completed</th>
                    <th className="px-5 py-3">Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {trainingLogs.map((log: any) => {
                    const learner = learnerByUserId.get(log.user_id) as any;
                    return (
                      <tr key={log.id}>
                        <td className="px-5 py-4">{log.work_date || '—'}</td>
                        <td className="px-5 py-4 font-black">{learner?.full_name || 'Student'}</td>
                        <td className="px-5 py-4 capitalize">
                          {String(log.category || 'training').replaceAll('_', ' ')}
                        </td>
                        <td className="px-5 py-4 font-black">{log.hours_claimed ?? 0}</td>
                        <td className="max-w-lg px-5 py-4 text-slate-700">{log.notes || '—'}</td>
                        <td className="px-5 py-4 capitalize">
                          {log.approval_status || log.status || 'submitted'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="p-8 text-center text-sm font-semibold text-slate-500">
              No training logs have been submitted yet.
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-black text-slate-950">Program Holder follow-up notes</h2>
          <p className="mt-1 text-sm text-slate-600">Notes entered in this Program Holder’s applicant workflow appear here for Admin review with outcome and update time.</p>
          <div className="mt-4 grid gap-3">
            {applicantNotes?.length ? applicantNotes.map((note: any) => (
              <article key={note.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-black">{note.applicant_name || note.applicant_email || 'Applicant'}</p>
                  <span className="text-xs font-bold uppercase text-slate-500">{note.call_outcome || 'note recorded'}</span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{note.call_notes}</p>
                <p className="mt-2 text-xs text-slate-500">{note.updated_at ? new Date(note.updated_at).toLocaleString() : note.call_date || ''}</p>
              </article>
            )) : <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">No Program Holder follow-up notes have been recorded.</p>}
          </div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-black text-slate-950">
                <Users className="h-5 w-5 text-violet-700" />
                Learner roster
              </h2>
              <p className="mt-1 text-sm font-medium text-slate-600">
                Learners connected through canonical program enrollments.
              </p>
            </div>
            <span className="rounded-full bg-violet-100 px-3 py-1 text-xs font-black text-violet-900">
              {learners.length} learner{learners.length === 1 ? '' : 's'}
            </span>
          </div>
          {rosterError ? (
            <p className="p-6 text-sm font-bold text-rose-700">
              The learner roster could not be loaded.
            </p>
          ) : learners.length ? (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50 text-xs font-black uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-5 py-3">Learner</th>
                    <th className="px-5 py-3">Program</th>
                    <th className="px-5 py-3">State</th>
                    <th className="px-5 py-3">Progress</th>
                    <th className="px-5 py-3">Training dates</th>
                    <th className="px-5 py-3">Closeout</th>
                    <th className="px-5 py-3">Enrolled</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {learners.map((learner: any) => {
                    const program = programById.get(learner.program_id) as any;
                    return (
                      <tr key={learner.id} className={learner.at_risk ? 'bg-amber-50' : 'bg-white'}>
                        <td className="px-5 py-4">
                          {learner.user_id ? (
                            <Link
                              href={`/students/${learner.user_id}`}
                              className="font-black text-brand-blue-700 hover:underline"
                            >
                              {learner.full_name || learner.email || 'Learner'}
                            </Link>
                          ) : (
                            <span className="font-black text-slate-900">
                              {learner.full_name || learner.email || 'Learner'}
                            </span>
                          )}
                          <p className="mt-1 text-xs text-slate-500">
                            {learner.email || 'No email recorded'}
                          </p>
                        </td>
                        <td className="px-5 py-4 font-semibold text-slate-800">
                          {program?.title || program?.name || 'Program'}
                        </td>
                        <td className="px-5 py-4 capitalize text-slate-700">
                          {String(
                            learner.enrollment_state || learner.status || 'unknown',
                          ).replaceAll('_', ' ')}
                        </td>
                        <td className="px-5 py-4 font-bold text-slate-800">
                          {Number(learner.progress_percent || 0)}%
                        </td>
                        <td className="px-5 py-4 text-xs text-slate-700">
                          <span className="block">
                            Start: {learner.training_start_date || 'Missing'}
                          </span>
                          <span className="block">
                            Expected: {learner.expected_end_date || learner.training_end_date || 'Missing'}
                          </span>
                          <span className="block">Actual completion: {(learner.completion_date || learner.completed_at)?.slice(0, 10) || 'Not documented'}</span>
                        </td>
                        <td className="px-5 py-4 text-xs text-slate-700">
                          {learner.training_start_date &&
                          (learner.completion_date || learner.completed_at) &&
                          Number(learner.total_hours_completed || 0) > 0 &&
                          learner.lms_completed &&
                          learner.practical_skills_verified &&
                          learner.certificate_issued_at ? (
                            <span className="font-black text-emerald-700">Complete</span>
                          ) : (
                            <span className="font-black text-amber-700">Missing items</span>
                          )}
                        </td>
                        <td className="px-5 py-4 text-slate-600">
                          {learner.enrolled_at
                            ? new Date(learner.enrolled_at).toLocaleDateString()
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="p-8 text-center text-sm font-semibold text-slate-500">
              No learners are currently assigned to this Program Holder.
            </p>
          )}
        </section>

        {canDecide && (
          <AssignApplicantsPanel
            holderId={id}
            holderName={displayName}
            programs={(programs ?? [])
              .filter((program: any) => program?.slug)
              .map((program: any) => ({
                id: program.id,
                slug: program.slug,
                title: program.title || program.name || program.slug,
              }))}
            assignedCount={assignedApplicantsCount ?? 0}
          />
        )}
        {canDecide && <ProgramHolderBankingReview holderId={id} />}
        {canDecide && <ProgramHolderAdminDocumentUpload holderId={id} />}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-black text-slate-950">Protected onboarding records</h2>
          <p className="mt-2 text-sm text-slate-700">{BUSINESS_REGISTRATION_GUIDANCE}</p>
          {documentsError || assignmentsError || programsError ? (
            <p role="alert" className="mt-3 text-sm text-red-800">The complete onboarding checklist could not be loaded.</p>
          ) : (
            <ul className="mt-4 space-y-2 text-sm text-slate-700">
              {requirements.map(({ type, label }) => (
                <li key={type} className="flex flex-wrap justify-between gap-2">
                  <span>{label}</span>
                  <span className="font-semibold capitalize">{programHolderRequirementStatus(documents ?? [], type)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 space-y-2">
            {documentsError ? null : documents?.length ? (
              documents.map((document: any) => (
                <div
                  key={document.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4"
                >
                  <div>
                    <p className="font-bold">{documentLabels.get(document.document_type) ?? document.document_type.replaceAll('_', ' ')}</p>
                    <p className="text-xs text-slate-500">{document.file_name}</p>
                  </div>
                  <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-black uppercase text-amber-900">
                    {programHolderDocumentStatus(document)}
                  </span>
                </div>
              ))
            ) : (
              <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">
                No Program Holder onboarding documents are on file.
              </p>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-black text-slate-950">
              <DollarSign className="h-5 w-5 text-emerald-700" />
              Funding &amp; payouts
            </h2>
            <Link href="/funding" className="text-sm font-bold text-brand-blue-700 hover:underline">
              ITA vouchers
            </Link>
          </div>
          <p className="mt-2 text-sm text-slate-700">
            {payoutAccount
              ? `Payout account: ${payoutAccount.payout_provider ?? 'No provider selected'} · verification ${formatPayoutStatus(payoutAccount.verification_status)} · payouts ${payoutAccount.payouts_enabled ? 'enabled' : 'not enabled'}`
              : 'No payout account is on file for this Program Holder.'}
          </p>
          {payoutSchedulesError ? (
            <p role="alert" className="mt-3 text-sm font-bold text-rose-700">
              The payout schedules could not be loaded.
            </p>
          ) : payoutSchedules?.length ? (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50 text-xs font-black uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Learner</th>
                    <th className="px-4 py-3">Program</th>
                    <th className="px-4 py-3">Total</th>
                    <th className="px-4 py-3">First installment</th>
                    <th className="px-4 py-3">On completion</th>
                    <th className="px-4 py-3">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payoutSchedules.map((schedule: any) => (
                    <tr key={schedule.id}>
                      <td className="px-4 py-3 font-semibold text-slate-800">
                        {learnerNameByEnrollment.get(schedule.enrollment_id) ?? 'Learner'}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {programById.get(schedule.program_id)?.title || programById.get(schedule.program_id)?.name || 'Program'}
                      </td>
                      <td className="px-4 py-3 font-bold text-slate-900">{formatMoney(schedule.total_payout_cents)}</td>
                      <td className="px-4 py-3 text-slate-700">
                        {formatMoney(schedule.increment_1_cents)}{' '}
                        <span className="text-xs font-semibold capitalize text-slate-500">
                          ({formatPayoutStatus(schedule.increment_1_status)})
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {formatMoney(schedule.increment_2_cents)}{' '}
                        <span className="text-xs font-semibold capitalize text-slate-500">
                          ({formatPayoutStatus(schedule.increment_2_status)})
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {schedule.created_at ? new Date(schedule.created_at).toLocaleDateString() : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">
              No payout schedules have been created for this Program Holder yet. A schedule is created
              from the signed agreement when a learner is assigned.
            </p>
          )}
        </section>

        <section className="grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-indigo-700" />
              <h2 className="text-lg font-black text-slate-950">Assigned programs</h2>
            </div>
            <div className="mt-4 space-y-3">
              {(assignments ?? []).length ? (
                (assignments ?? []).map((assignment: any) => {
                  const program = programById.get(assignment.program_id) as any;
                  return (
                    <div
                      key={assignment.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="font-black text-slate-950">
                        {program?.title || program?.name || 'Program'}
                      </div>
                      <div className="mt-1 text-xs font-semibold text-slate-500">
                        {assignment.role_in_program || 'Program holder'} ·{' '}
                        {assignment.status || 'active'}
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm font-semibold text-slate-500">
                  No programs assigned yet.
                </div>
              )}
            </div>
          </div>

          <aside className="space-y-5">
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-5">
              <div className="flex items-center gap-2 font-black text-indigo-950">
                <ShieldCheck className="h-5 w-5" />
                Reviewer direction
              </div>
              <ol className="mt-3 space-y-2 text-sm font-medium text-indigo-950">
                <li>1. Verify organization and contact details.</li>
                <li>2. Confirm the correct programs are assigned.</li>
                <li>3. Approve only when access and program ownership are verified.</li>
                <li>4. Suspend or reject access when requirements are not met.</li>
              </ol>
            </div>

            {canDecide && (
              <form
                action={updateStatus}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <label className="text-sm font-black text-slate-900">
                  Change status
                  <select
                    name="status"
                    defaultValue={holder.status || 'active'}
                    className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold"
                  >
                    <option value="pending">Pending</option>
                    <option value="approved_pending_mou">Approved — MOU pending</option>
                    <option value="approved">Approved</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                    <option value="suspended">Suspended</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </label>
                <button
                  type="submit"
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-700 px-4 py-2.5 text-sm font-black text-white hover:bg-indigo-800"
                >
                  <Users className="h-4 w-4" />
                  Save status
                </button>
              </form>
            )}
          </aside>
        </section>
      </div>
    </main>
  );
}
