import Link from 'next/link';
import { requireRole } from '@/lib/auth/require-role';
import { loadLearnerWorkspace } from '@/lib/learner/workspace';
import { createClient } from '@/lib/supabase/server';
import { BillingAuthorizationUpload } from './BillingAuthorizationUpload';
import { ParisCareerGuide } from '@/components/career/ParisCareerGuide';
import { requireAdminClient } from '@/lib/supabase/admin';
import { loadLearnerBillingRequirement } from '@/lib/billing/learner-billing-requirement';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';

export const dynamic = 'force-dynamic';

export default async function LearnerDocumentsPage() {
  const { user } = await requireRole(['student', 'learner', 'apprentice', 'barber_apprentice', 'cosmetology_apprentice', 'admin']);
  const admin = await requireAdminClient();
  // Dec 7, 2026: this page keyed everything to the signed-in user's own id,
  // so in an admin portal preview the #billing-authorization section never
  // rendered the previewed learner's release — every "payment setup" link
  // from the billing surfaces landed on an empty section. Resolve the
  // preview subject the same way the Billing page does.
  const subject = await resolvePortalPreviewSubject(admin, user.id);
  const subjectId = subject.userId ?? user.id;
  const readOnly = subject.previewing;
  const workspace = await loadLearnerWorkspace(subjectId);
  const db = await createClient();
  const billingRequirement = await loadLearnerBillingRequirement(admin, subjectId);
  const { data: billingAuthorizations } = await db
    .from('billing_migration_authorizations')
    .select('id,billing_schedule_id,product_name,amount_cents,cadence,status,document_name,rejection_reason')
    .eq('user_id', subjectId)
    .in('status', ['requested', 'submitted', 'approved', 'rejected'])
    .order('created_at', { ascending: false });
  const scheduleIds = (billingAuthorizations || [])
    .map((authorization) => authorization.billing_schedule_id)
    .filter(Boolean) as string[];
  const { data: billingSchedules } = scheduleIds.length
    ? await admin
        .from('billing_schedules')
        .select('id,provider_status,provider_approval_url')
        .in('id', scheduleIds)
    : { data: [] };
  const scheduleById = new Map((billingSchedules || []).map((schedule) => [schedule.id, schedule]));
  return (
    <div className="mx-auto max-w-5xl">
      <ParisCareerGuide current="documents" done={['orientation', 'dashboard', 'email']} />
      <h1 className="mt-6 text-3xl font-black">Documents & Records</h1>
      <p className="mt-2 text-slate-700">
        Review required documents, submitted evidence, agreements, certificates, and permanent
        learner records.
      </p>
      {workspace.warnings.length > 0 ? (
        <div role="alert" className="mt-4 rounded-xl border border-amber-400 bg-amber-50 p-4">
          <p className="font-bold">Some records could not be loaded. Refresh this page or contact learner support if the problem continues.</p>
          <Link href="/lms/support" className="font-bold underline">Contact learner support</Link>
        </div>
      ) : null}
      <div className="mt-5 flex flex-wrap gap-3">
        <Link
          href="/lms/agreements"
          className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-black text-slate-950"
        >
          Agreements
        </Link>
        <Link
          href="/lms/certificates"
          className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-black text-slate-950"
        >
          Certificates
        </Link>
      </div>
      <section aria-labelledby="learner-agreements" className="mt-6 rounded-2xl border bg-white p-6">
        <h2 id="learner-agreements" className="text-xl font-black">Your handbook, MOU & agreements</h2>
        <p className="mt-2 text-sm text-slate-700">These documents stay available to read after you sign them. Your saved acknowledgement is shown below.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {workspace.agreements.map((agreement) => (
            <article key={agreement.type} className="rounded-xl border p-4">
              <Link href={agreement.documentUrl} className="font-black text-blue-800 underline">{agreement.title}</Link>
              <p className="mt-2 text-sm">{agreement.description}</p>
              <p className="mt-2 text-sm font-bold">{agreement.signed ? `Acknowledged${agreement.acceptedAt ? ` · ${new Date(agreement.acceptedAt).toLocaleDateString()}` : ''}` : 'Acknowledgement required'}</p>
            </article>
          ))}
        </div>
        <Link href="/lms/handbook" className="mt-4 inline-block font-black text-blue-800 underline">Open handbook & full policy manual</Link>
      </section>
      {!billingAuthorizations?.length && billingRequirement.required ? (
        <section
          id="billing-authorization"
          role="alert"
          className="mt-6 scroll-mt-24 rounded-2xl border-2 border-red-400 bg-red-50 p-6"
        >
          <h2 className="text-xl font-black text-red-950">
            Mandatory to-do: recurring-payment release
          </h2>
          <p className="mt-2 font-semibold leading-6 text-red-900">
            This self-pay enrollment requires a signed recurring-payment release. Your payment
            terms have not been issued yet, so Elevate billing must configure them before you can
            upload the completed release. This item remains open until the release is approved.
          </p>
          <Link
            href="/lms/support?topic=billing-setup"
            className="mt-4 inline-flex rounded-xl bg-red-800 px-5 py-3 font-black text-white"
          >
            Contact billing setup
          </Link>
        </section>
      ) : null}
      {(billingAuthorizations || []).map((authorization) => {
        const schedule = scheduleById.get(authorization.billing_schedule_id || '');
        const releaseApproved = authorization.status === 'approved';
        const automaticPaymentsActive =
          releaseApproved && schedule?.provider_status === 'active';
        const tone = automaticPaymentsActive
          ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
          : releaseApproved
            ? 'border-amber-300 bg-amber-50 text-amber-950'
            : 'border-red-400 bg-red-50 text-red-950';
        return (
          <section
            key={authorization.id}
            id="billing-authorization"
            role={releaseApproved ? undefined : 'alert'}
            className={`mt-6 scroll-mt-24 rounded-2xl border-2 p-6 ${tone}`}
          >
            <h2 className="text-xl font-black">
              {automaticPaymentsActive
                ? 'Recurring-payment setup complete'
                : releaseApproved
                  ? 'Release approved — PayPal setup required'
                  : 'Mandatory to-do: recurring-payment release'}
            </h2>
            <p className="mt-2 font-semibold">
              The recurring-payment release for {authorization.product_name} covers{' '}
              {new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
                Number(authorization.amount_cents) / 100,
              )}{' '}
              {authorization.cadence}. After approval, connect the PayPal billing agreement once;
              future payments run automatically and are recorded in QuickBooks.
            </p>
            <p className="mt-2 text-sm font-bold capitalize">
              Status: {authorization.status.replace('_', ' ')}
            </p>
            {authorization.document_name ? (
              <p className="mt-1 text-sm">Uploaded: {authorization.document_name}</p>
            ) : null}
            {authorization.rejection_reason ? (
              <p className="mt-2 font-bold text-red-800">
                Correction needed: {authorization.rejection_reason}
              </p>
            ) : null}
            {automaticPaymentsActive ? (
              <p className="mt-3 text-sm font-bold text-emerald-800">
                Automatic weekly payments are active. You do not need to pay individual invoices.
              </p>
            ) : releaseApproved && schedule?.provider_approval_url ? (
              <a
                href={schedule.provider_approval_url}
                className="mt-4 inline-flex rounded-xl bg-blue-700 px-5 py-3 font-black text-white"
              >
                Approve automatic payments in PayPal
              </a>
            ) : !releaseApproved && authorization.status !== 'submitted' && !readOnly ? (
              <BillingAuthorizationUpload authorizationId={authorization.id} />
            ) : !releaseApproved && authorization.status !== 'submitted' && readOnly ? (
              <p className="mt-3 text-sm font-semibold">
                Admin preview is read-only — the learner completes this upload in their own
                sign-in.
              </p>
            ) : releaseApproved ? (
              <p className="mt-3 text-sm font-semibold">
                Elevate billing is preparing your PayPal approval link.
              </p>
            ) : (
              <p className="mt-3 text-sm font-semibold">
                Your document is awaiting staff review.
              </p>
            )}
          </section>
        );
      })}
      {workspace.requirements.length === 0 ? (
        <div role="alert" className="mt-6 rounded-2xl border-2 border-red-300 bg-red-50 p-6">
          <h2 className="font-black text-red-950">Document requirements are not configured</h2>
          <p className="mt-2 text-red-900">
            This does not mean onboarding is complete. Learner support must configure the
            requirements for your program.
          </p>
          <Link
            href="/lms/support"
            className="mt-4 inline-flex rounded-xl bg-red-700 px-5 py-3 font-black text-white"
          >
            Contact learner support
          </Link>
        </div>
      ) : (
        <div id="required-documents" className="mt-6 scroll-mt-24 space-y-4">
          {workspace.requirements.map((requirement) => {
            const complete = ['verified', 'completed'].includes(requirement.status);
            const urgent =
              !complete &&
              (requirement.priority === 'high' ||
                requirement.priority === 'urgent' ||
                (requirement.due_date && new Date(requirement.due_date) < new Date()));
            return (
              <article
                key={requirement.id}
                className={`rounded-2xl border-l-4 p-5 ${complete ? 'border-emerald-500 bg-emerald-50' : urgent ? 'border-red-600 bg-red-50' : 'border-amber-500 bg-amber-50'}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-black">{requirement.title}</h2>
                  <span className="rounded-full bg-white px-3 py-1 text-xs font-black capitalize">
                    {requirement.status.replace(/_/g, ' ')}
                  </span>
                </div>
                {requirement.description ? (
                  <p className="mt-2 text-sm">{requirement.description}</p>
                ) : null}
                {requirement.due_date ? (
                  <p className="mt-2 text-sm font-bold">
                    Due {new Date(requirement.due_date).toLocaleDateString()}
                  </p>
                ) : null}
                {!complete ? (
                  <Link
                    href={`/lms/documents/upload?requirement=${requirement.id}`}
                    className="mt-4 inline-flex rounded-xl bg-slate-950 px-4 py-2 text-sm font-black text-white"
                  >
                    {requirement.status === 'rejected' ? 'Replace document' : 'Upload document'}
                  </Link>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
