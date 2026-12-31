import { loadHolderOnlineStudy } from '@/lib/program-holder/online-study';
import { ProgramHolderOnlineStudy } from '@/components/program-holder/ProgramHolderOnlineStudy';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle,
  CreditCard,
  ExternalLink,
  FileText,
  Mail,
  User,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import EnrollmentVoucherPanel from '@/components/admin/EnrollmentVoucherPanel';
import { logger } from '@/lib/logger';
import { OpenLearnerPortalButton } from '@/components/admin/students/OpenLearnerPortalButton';
import { AuthorizationActions } from '../../billing/subscriptions/AuthorizationActions';
import { StudentStatusControls } from '@/components/admin/students/StudentStatusControls';
import { LessonProgressManager, type ManagedCourse } from './LessonProgressManager';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false }, title: 'Student Profile | Admin' };

function fmtDate(value: string | null | undefined) {
  return value
    ? new Date(value).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : '—';
}
function fmtUsd(cents: number | null | undefined) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
    Number(cents || 0) / 100,
  );
}
function Badge({ status }: { status: string | null | undefined }) {
  const value = status || 'unknown';
  return (
    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-black capitalize text-slate-700">
      {value.replaceAll('_', ' ')}
    </span>
  );
}
function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-start gap-3 border-b border-slate-100 py-2.5 last:border-0">
      <span className="min-w-0 break-words text-xs font-bold text-slate-500">{label}</span>
      <span className="min-w-0 [overflow-wrap:anywhere] text-sm text-slate-800">
        {value || '—'}
      </span>
    </div>
  );
}

export default async function StudentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect('/login');

  const db = await requireAdminClient();
  const { data: adminProfile } = await db
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!['admin', 'super_admin', 'staff'].includes(adminProfile?.role ?? ''))
    redirect('/unauthorized');

  const { data: student } = await db
    .from('profiles')
    .select(
      'id,full_name,first_name,last_name,email,phone,address,city,state,zip,created_at,enrollment_status,funding_source,student_number,date_of_birth,emergency_contact_name,emergency_contact_phone,last_login_at,last_sign_in_at,role,onboarding_completed,status,suspended,is_active',
    )
    .eq('id', id)
    .maybeSingle();
  if (!student) notFound();

  const [{ data: apprentice }, authRecord] = await Promise.all([
    db.from('apprentices').select('shop_id,host_shop_id,status').eq('user_id', id).maybeSingle(),
    db.auth.admin.getUserById(id),
  ]);
  const assignedShopId = apprentice?.host_shop_id || apprentice?.shop_id;
  const { data: assignedShop } = assignedShopId
    ? await db.from('host_shops').select('id,name').eq('id', assignedShopId).maybeSingle()
    : { data: null };
  const lastSignIn =
    authRecord.data?.user?.last_sign_in_at || student.last_login_at || student.last_sign_in_at;

  const [enrollmentsRes, applicationsRes, progressRes, billingRes, authorizationsRes] = await Promise.all([
    db
      .from('program_enrollments')
      .select(
        'id,user_id,status,enrolled_at,payment_status,amount_paid_cents,program_id,program_slug,program_holder_id,student_start_date,voucher_issued_date,voucher_paid_date,payout_due_date,payout_status,payout_paid_date,payout_notes',
      )
      .eq('user_id', id)
      .order('enrolled_at', { ascending: false }),
    db
      .from('applications')
      .select(
        'id,email,status,program_interest,program_slug,created_at,submitted_at,reviewed_at,review_notes,funding_type',
      )
      .eq('user_id', id)
      .order('created_at', { ascending: false }),
    db
      .from('lesson_progress')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', id)
      .eq('completed', true),
    db
      .from('billing_invoices')
      .select(
        'id,provider,provider_invoice_id,invoice_number,total_cents,status,due_at,paid_at,created_at,fulfillment_type,fulfillment_payload',
      )
      .eq('customer_external_key', `user:${id}`)
      .order('created_at', { ascending: false })
      .limit(20),
    // Dec 7, 2026: a learner's submitted recurring-payment release was
    // invisible on this profile (Brylee Hughes's release sat "awaiting staff
    // approval" learner-side with no admin surface here). The approval queue
    // lives at /billing/subscriptions; surface the same records + actions on
    // the student profile so staff can act from the record they are viewing.
    db
      .from('billing_migration_authorizations')
      .select(
        'id,product_name,amount_cents,cadence,status,document_name,document_path,billing_schedule_id,submitted_at,rejection_reason,created_at',
      )
      .eq('user_id', id)
      .neq('status', 'superseded')
      .order('created_at', { ascending: false })
      .limit(5),
  ]);

  if (enrollmentsRes.error)
    logger.error('[student-detail] enrollments query failed', enrollmentsRes.error);
  if (applicationsRes.error)
    logger.error('[student-detail] applications query failed', applicationsRes.error);

  const enrollments = enrollmentsRes.data ?? [];
  const hvacEnrollments = enrollments.filter((row) => row.program_slug === 'hvac-technician');
  const onlineStudySessions = await loadHolderOnlineStudy(db, hvacEnrollments);
  const applications = applicationsRes.data ?? [];
  const billingInvoices = (billingRes.data ?? []).filter(isIssuedStudentInvoice);
  const billingAuthorizations = authorizationsRes.data ?? [];
  const programIds = [
    ...new Set(
      enrollments.map((row) => row.program_id).filter((value): value is string => Boolean(value)),
    ),
  ];
  const programNames: Record<string, string> = {};
  if (programIds.length) {
    const { data: programs } = await db.from('programs').select('id,title').in('id', programIds);
    for (const program of programs ?? []) programNames[program.id] = program.title;
  }

  const managedCourses: ManagedCourse[] = [];
  if (programIds.length) {
    const [directCourses, linkedCourses] = await Promise.all([
      db.from('courses').select('id').in('program_id', programIds),
      db.from('program_courses').select('course_id').in('program_id', programIds),
    ]);
    const courseIds = [
      ...new Set(
        [
          ...(directCourses.data ?? []).map((row) => row.id),
          ...(linkedCourses.data ?? []).map((row) => row.course_id),
        ].filter((value): value is string => Boolean(value)),
      ),
    ];
    if (courseIds.length) {
      const [coursesRes, lessonsRes, completedRes] = await Promise.all([
        db.from('courses').select('id,title').in('id', courseIds),
        db
          .from('course_lessons')
          .select('id,course_id,title,order_index')
          .in('course_id', courseIds)
          .order('order_index', { ascending: true }),
        db.from('lesson_progress').select('lesson_id').eq('user_id', id).eq('completed', true),
      ]);
      const completedLessons = new Set(
        (completedRes.data ?? []).map((row) => String(row.lesson_id)),
      );
      for (const course of coursesRes.data ?? []) {
        const lessons = (lessonsRes.data ?? [])
          .filter((lesson) => lesson.course_id === course.id)
          .map((lesson) => ({
            id: lesson.id,
            title: lesson.title || 'Untitled lesson',
            completed: completedLessons.has(lesson.id),
          }));
        if (lessons.length) managedCourses.push({ id: course.id, title: course.title, lessons });
      }
    }
  }

  const holderIds = [
    ...new Set(
      enrollments
        .map((row) => row.program_holder_id)
        .filter((value): value is string => Boolean(value)),
    ),
  ];
  const programHolders: Record<string, string> = {};
  if (holderIds.length) {
    const { data: holders } = await db
      .from('program_holders')
      .select('id,organization_name,name')
      .in('id', holderIds);
    for (const holder of holders ?? []) {
      programHolders[holder.id] = holder.organization_name || holder.name || 'Program Holder';
    }
  }
  const holderLinks = holderIds.map((holderId) => (
    <Link
      key={holderId}
      href={`/program-holders/${holderId}`}
      className="font-bold text-brand-blue-700 hover:underline"
    >
      {programHolders[holderId] || 'Program Holder'}
    </Link>
  ));

  const voucherPanels = await Promise.all(
    enrollments
      .filter((row) => row.student_start_date || row.voucher_issued_date || row.voucher_paid_date)
      .map(async (row) => {
        const { data: auditRows } = await db
          .from('enrollment_voucher_audit')
          .select(
            'id,changed_by,field_changed:field_name,old_value,new_value,changed_at,notes:note',
          )
          .eq('enrollment_id', row.id)
          .order('changed_at', { ascending: false });

        const auditLog = (auditRows ?? []).map((audit) => ({
          id: audit.id,
          changed_at: audit.changed_at,
          changed_by_name: audit.changed_by || 'Admin',
          field_name: audit.field_changed || 'voucher',
          old_value: audit.old_value ?? null,
          new_value: audit.new_value ?? null,
          note: audit.notes ?? null,
        }));

        return {
          enrollment: row,
          auditLog,
        };
      }),
  );

  const name =
    student.full_name ||
    [student.first_name, student.last_name].filter(Boolean).join(' ') ||
    'Student';
  const initials = name
    .split(' ')
    .map((part: string) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <div className="flex items-center gap-2 text-sm text-slate-500">
        <Link href="/dashboard">Dashboard</Link>
        <span>/</span>
        <Link href="/students">Students</Link>
        <span>/</span>
        <span className="font-bold text-slate-900">{name}</span>
      </div>

      <section className="flex flex-wrap items-start gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <Link href="/students" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-950 text-lg font-black text-white">
          {initials}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-black text-slate-950">{name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge status={student.enrollment_status} />
            {student.student_number && (
              <span className="font-mono text-xs text-slate-500">#{student.student_number}</span>
            )}
            <span className="text-xs text-slate-500">Joined {fmtDate(student.created_at)}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          {['admin', 'super_admin'].includes(adminProfile?.role ?? '') && (
            <Link
              href={'/reports/student-progress/' + student.id}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold text-slate-700"
            >
              <FileText className="h-4 w-4" />
              Progress reports
            </Link>
          )}
          <Link
            href={`/students/${student.id}/binder`}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold text-slate-700"
          >
            <FileText className="h-4 w-4" />
            Binder
          </Link>
          <OpenLearnerPortalButton
            studentId={student.id}
            label={apprentice ? 'Preview apprentice dashboard' : 'Preview learner dashboard'}
          />
          {student.email && (
            <a
              href={`mailto:${student.email}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold text-slate-700"
            >
              <Mail className="h-4 w-4" />
              Email
            </a>
          )}
          {['admin', 'super_admin'].includes(adminProfile?.role ?? '') && (
            <StudentStatusControls
              userId={student.id}
              studentName={name}
              status={student.status}
              suspended={student.suspended}
              isActive={student.is_active}
            />
          )}
        </div>
      </section>

      {hvacEnrollments.length > 0 && (
        <ProgramHolderOnlineStudy
          sessions={onlineStudySessions}
          enrollments={enrollments.map((row) => ({ ...row, full_name: name }))}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-[.75fr_1.25fr]">
        <aside className="min-w-0 space-y-4">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 flex items-center gap-2 font-black text-slate-950">
              <User className="h-4 w-4" />
              Profile
            </h2>
            <InfoRow label="Email" value={student.email} />
            <InfoRow label="Account type" value={apprentice ? 'Apprentice' : student.role} />
            {apprentice && (
              <InfoRow label="Host Shop" value={assignedShop?.name || 'Not assigned'} />
            )}
            <InfoRow label="Phone" value={student.phone} />
            <InfoRow
              label="Location"
              value={[student.city, student.state, student.zip].filter(Boolean).join(', ')}
            />
            <InfoRow label="Date of Birth" value={fmtDate(student.date_of_birth)} />
            <InfoRow label="Funding Source" value={student.funding_source} />
            <InfoRow
              label="Program Holder"
              value={
                holderLinks.length ? (
                  <span className="flex flex-col gap-1">{holderLinks}</span>
                ) : (
                  'Not assigned'
                )
              }
            />
            <InfoRow
              label="Onboarding"
              value={student.onboarding_completed ? 'Complete' : 'Incomplete'}
            />
            <InfoRow label="Last Sign-in" value={fmtDate(lastSignIn)} />
          </section>
          {(student.emergency_contact_name || student.emergency_contact_phone) && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="font-black text-slate-950">Emergency Contact</h2>
              <div className="mt-3">
                <InfoRow label="Name" value={student.emergency_contact_name} />
                <InfoRow label="Phone" value={student.emergency_contact_phone} />
              </div>
            </section>
          )}
        </aside>

        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Enrollments', enrollments.length, BookOpen],
              // Dec 7, 2026 (T1): the header previously showed only the
              // program-enrollment count ("Enrollments 1") while Lesson
              // progress below listed the student's courses (2 for Crystal
              // Simms) — the two figures contradicted each other. Courses
              // are counted from the same managedCourses set the Lesson
              // progress section renders, so the numbers agree by
              // construction.
              ['Courses', managedCourses.length, BookOpen],
              ['Applications', applications.length, FileText],
              ['Lessons Done', progressRes.count ?? 0, CheckCircle],
            ].map(([label, value, Icon]) => {
              const ItemIcon = Icon as typeof BookOpen;
              return (
                <div
                  key={String(label)}
                  className="rounded-xl border border-slate-200 bg-white p-4 text-center shadow-sm"
                >
                  <ItemIcon className="mx-auto h-4 w-4 text-brand-blue-700" />
                  <p className="mt-2 text-2xl font-black text-slate-950">{String(value)}</p>
                  <p className="text-xs font-bold text-slate-500">{String(label)}</p>
                </div>
              );
            })}
          </div>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="flex items-center gap-2 font-black text-slate-950">
                <BookOpen className="h-4 w-4" />
                Enrollments
              </h2>
            </div>
            {enrollments.length ? (
              <div className="divide-y divide-slate-100">
                {enrollments.map((row) => (
                  <div key={row.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-slate-900">
                        {programNames[row.program_id || ''] || row.program_slug || 'Program'}
                      </p>
                      <p className="text-xs text-slate-500">Enrolled {fmtDate(row.enrolled_at)}</p>
                    </div>
                    {Number(row.amount_paid_cents || 0) > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600">
                        <CreditCard className="h-3.5 w-3.5" />
                        {fmtUsd(row.amount_paid_cents)}
                      </span>
                    )}
                    <Badge status={row.status} />
                  </div>
                ))}
              </div>
            ) : (
              <p className="p-6 text-sm text-slate-500">No enrollments.</p>
            )}
          </section>

          {managedCourses.length > 0 && (
            <LessonProgressManager studentId={student.id} courses={managedCourses} />
          )}

          {voucherPanels.map(({ enrollment, auditLog }) => (
            <EnrollmentVoucherPanel
              key={enrollment.id}
              data={{
                enrollment_id: enrollment.id,
                student_name: name,
                program_name:
                  programNames[enrollment.program_id || ''] || enrollment.program_slug || 'Program',
                partner_name: enrollment.program_holder_id
                  ? programHolders[enrollment.program_holder_id] || null
                  : null,
                student_start_date: enrollment.student_start_date,
                voucher_issued_date: enrollment.voucher_issued_date,
                voucher_paid_date: enrollment.voucher_paid_date,
                payout_due_date: enrollment.payout_due_date,
                payout_status:
                  (enrollment.payout_status as
                    | 'not_triggered'
                    | 'pending'
                    | 'due'
                    | 'overdue'
                    | 'paid'
                    | 'voided') || 'not_triggered',
                payout_paid_date: enrollment.payout_paid_date,
                payout_paid_by_name: null,
                payout_notes: enrollment.payout_notes,
                audit_log: auditLog,
              }}
            />
          ))}

          {billingAuthorizations.length ? (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 font-black text-slate-950">
                  <CreditCard className="h-4 w-4" />
                  Recurring-payment release
                </h2>
                <Link
                  href="/billing/subscriptions"
                  className="text-xs font-bold text-brand-blue-700 underline"
                >
                  Open the full approval queue
                </Link>
              </div>
              <div className="mt-3 divide-y divide-slate-100">
                {billingAuthorizations.map((authorization: any) => (
                  <div key={authorization.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <p className="font-bold text-slate-900">
                        {authorization.product_name || 'Tuition plan'} —{' '}
                        {fmtUsd(authorization.amount_cents)} {authorization.cadence}
                      </p>
                      <p className="text-xs capitalize text-slate-500">
                        Status: {authorization.status}
                        {authorization.document_name
                          ? ` · Uploaded: ${authorization.document_name}`
                          : ' · No document uploaded'}
                        {authorization.submitted_at
                          ? ` · Submitted ${fmtDate(authorization.submitted_at)}`
                          : ''}
                        {authorization.billing_schedule_id
                          ? ' · Schedule linked'
                          : ' · No schedule linked'}
                      </p>
                      {authorization.rejection_reason ? (
                        <p className="text-xs font-bold text-red-700">
                          Correction needed: {authorization.rejection_reason}
                        </p>
                      ) : null}
                    </div>
                    <AuthorizationActions
                      id={authorization.id}
                      status={authorization.status}
                      hasDocument={Boolean(authorization.document_path)}
                      hasSchedule={Boolean(authorization.billing_schedule_id)}
                    />
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 font-black text-slate-950">
                <CreditCard className="h-4 w-4" />
                Billing
              </h2>
              <span className="text-xs font-bold text-slate-500">
                {billingInvoices.length} recent invoice{billingInvoices.length === 1 ? '' : 's'}
              </span>
            </div>
            {billingInvoices.length ? (
              <div className="mt-3 divide-y divide-slate-100">
                {billingInvoices.map((invoice: any) => (
                  <div key={invoice.id} className="py-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="font-bold capitalize text-slate-900">
                          {invoice.provider || 'Elevate'}{' '}
                          {invoice.invoice_number ? `#${invoice.invoice_number}` : 'invoice'}
                        </p>
                        <p className="text-xs text-slate-500">
                          {invoice.fulfillment_type?.replaceAll('_', ' ') || 'billing'} ·{' '}
                          {fmtDate(invoice.paid_at || invoice.due_at || invoice.created_at)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-black text-slate-900">{fmtUsd(invoice.total_cents)}</p>
                        <Badge status={invoice.status} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-sm text-slate-500">No billing invoices recorded.</p>
            )}
          </section>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="flex items-center gap-2 font-black text-slate-950">
                <FileText className="h-4 w-4" />
                Applications
              </h2>
            </div>
            {applications.length ? (
              <div className="divide-y divide-slate-100">
                {applications.map((application) => {
                  const isUuid =
                    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                      application.id,
                    );
                  const reviewHref = isUuid
                    ? `/applications/review/${application.id}`
                    : `/applications?search=${encodeURIComponent(application.email || application.id)}`;
                  return (
                    <Link
                      key={application.id}
                      href={reviewHref}
                      className="flex items-center gap-3 px-5 py-4 hover:bg-slate-50"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-slate-900">
                          {application.program_interest ||
                            application.program_slug ||
                            'Program not recorded'}
                        </p>
                        <p className="text-xs text-slate-500">
                          Submitted {fmtDate(application.submitted_at || application.created_at)}
                          {application.funding_type ? ` · ${application.funding_type}` : ''}
                        </p>
                      </div>
                      <Badge status={application.status} />
                      <ExternalLink className="h-4 w-4 text-slate-400" />
                    </Link>
                  );
                })}
              </div>
            ) : (
              <p className="p-6 text-sm text-slate-500">No applications.</p>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
import { isIssuedStudentInvoice } from '@/lib/billing/invoice-display';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
