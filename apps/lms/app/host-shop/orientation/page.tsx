import { missingHostShopRegisteredStandards } from '@/lib/partners/host-shop-orientation-readiness';
import VisualDashboardOrientation from '@/components/orientation/VisualDashboardOrientation';
import Link from 'next/link';
import {
  hostShopOrientationDataUnavailable,
  HostShopOrientationRuleError,
  hostShopOrientationSignerAllowed,
  saveHostShopOrientation,
} from '@/lib/partners/host-shop-orientation-signing';
import { HOST_SHOP_CONTENT_AGREEMENT_VERSION } from '@/lib/partners/host-shop-content-agreement';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireRole } from '@/lib/auth/require-role';
import { HOST_SHOP_ROLES } from '@/lib/rbac/role-matrix';
import { getHostShopBoard } from '@/lib/partner/board';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  resolveRegisteredProgramContract,
  type RegisteredProgramContract,
} from '@/lib/apprenticeship/registered-program-contract';
import {
  buildHostShopApprenticeshipOrientation,
  getApprenticeApplicationUrl,
  HOST_SHOP_ORIENTATION_VERSION,
} from '@/lib/course-builder/templates/host-shop-apprenticeship-orientation';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Required Orientation | Host Shop Portal',
  robots: { index: false, follow: false },
};

const REQUIRED_POLICIES = [
  'registered-standard-source-of-truth',
  'competency-based-progression',
  'required-rti',
  'mentor-ratio',
  'probation',
  'progressive-wage-schedule',
  'paid-worker',
  'no-revenue-guarantee',
  'truthful-ojl',
  'geofence-integrity',
  'wioa-authorization-required',
  'no-double-billing',
  'transfer-credit-sponsor-approval',
] as const;

const ORIENTATION_ERROR_MESSAGES: Record<string, string> = {
  onboarding_requirements:
    'Complete the MOU, content agreement, and every current required document before signing.',
  signer_authority:
    'An authorized shop owner or partner administrator must sign from their own account.',
  registered_standard:
    'Every hosted registered occupation must have an active approved standard before signing.',
  signature: 'Enter the account holder name exactly as shown on the profile.',
  acknowledgment: 'Accept every required acknowledgment before signing.',
  document_changed:
    'A required document changed. Review the latest document status before signing again.',
  content_agreement: 'The current content-protection agreement must be accepted before signing.',
  receipt_conflict:
    'The prior orientation receipt no longer matches the active completion. Restart orientation.',
};

function orientationRuleErrorParam(code: string): string {
  if (code === 'HOST_SHOP_ORIENTATION_SIGNER_FORBIDDEN') return 'signer_authority';
  if (code === 'HOST_SHOP_ORIENTATION_CONTENT_AGREEMENT_MISSING') return 'content_agreement';
  if (code === 'HOST_SHOP_ORIENTATION_DOCUMENT_CHANGED') return 'document_changed';
  if (
    code === 'HOST_SHOP_ORIENTATION_STANDARD_CHANGED' ||
    code === 'HOST_SHOP_ORIENTATION_OCCUPATION_MISSING'
  )
    return 'registered_standard';
  if (code === 'HOST_SHOP_ORIENTATION_RECEIPT_CONFLICT') return 'receipt_conflict';
  if (code === 'HOST_SHOP_ORIENTATION_INVALID_SIGNATURE') return 'signature';
  return 'onboarding_requirements';
}

async function loadRegisteredContracts(
  db: SupabaseClient,
  board: Awaited<ReturnType<typeof getHostShopBoard>>,
): Promise<RegisteredProgramContract[]> {
  const contracts: RegisteredProgramContract[] = [];
  for (const program of board.registeredPrograms) {
    if (!program.programSlug) continue;
    const contract = await resolveRegisteredProgramContract(db, {
      programSlug: program.programSlug,
      partnerId: board.partner.id,
    });
    if (contract) contracts.push(contract);
  }
  if (!contracts.length && board.tradeInfo.registered && board.tradeInfo.programSlug) {
    const contract = await resolveRegisteredProgramContract(db, {
      programSlug: board.tradeInfo.programSlug,
      partnerId: board.partner.id,
    });
    if (contract) contracts.push(contract);
  }
  return Array.from(
    new Map(contracts.map((contract) => [contract.standard.rapidsCode, contract])).values(),
  );
}

async function completeOrientation(formData: FormData) {
  'use server';
  const { user } = await requireRole(HOST_SHOP_ROLES);
  const board = await getHostShopBoard(user.id);
  if (!board.partner?.id) throw new Error('HOST_SHOP_PARTNER_REQUIRED');
  if (
    !board.partner.mou_signed ||
    board.missingDocuments.length > 0 ||
    board.pendingDocuments.length > 0
  ) {
    redirect('/host-shop/orientation?error=onboarding_requirements');
  }

  const db = await requireAdminClient();
  if (!(await hostShopOrientationSignerAllowed(db, board.partner.id, user.id)))
    redirect('/host-shop/orientation?error=signer_authority');
  if (
    !board.documentsComplete ||
    hostShopOrientationDataUnavailable(board.unavailableData) ||
    board.contentAgreementSigned !== true
  )
    redirect('/host-shop/orientation?error=onboarding_requirements');
  const contracts = await loadRegisteredContracts(db, board);
  const primaryContract = contracts[0];
  if (!primaryContract) redirect('/host-shop/orientation?error=registered_standard');
  if (board.unconfiguredPrograms.length > 0 || missingHostShopRegisteredStandards(board).length > 0)
    redirect('/host-shop/orientation?error=registered_standard');

  const { data: profile } = await db
    .from('profiles')
    .select('full_name')
    .eq('id', user.id)
    .maybeSingle();
  const signerName = String(formData.get('signerName') || '').trim();
  if (!profile?.full_name || signerName.toLowerCase() !== profile.full_name.trim().toLowerCase())
    redirect('/host-shop/orientation?error=signature');
  for (const policy of REQUIRED_POLICIES)
    if (formData.get(policy) !== 'on') redirect('/host-shop/orientation?error=acknowledgment');

  const requestHeaders = await headers();
  const ip =
    requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    requestHeaders.get('x-real-ip') ||
    'unknown';
  const userAgent = requestHeaders.get('user-agent') || 'unknown';
  const signedAt = new Date().toISOString();
  const signedPayload = {
    partnerId: board.partner.id,
    shopName: board.partner.name || board.shops[0]?.name || 'Host Shop',
    signerName,
    signerUserId: user.id,
    orientationVersion: HOST_SHOP_ORIENTATION_VERSION,
    contentAgreementVersion: HOST_SHOP_CONTENT_AGREEMENT_VERSION,
    sponsorRegistration: primaryContract.sponsor.registrationNumber,
    registeredOccupations: contracts.map((contract) => ({
      standardKey: contract.standardKey,
      standardVersionKey: contract.standardVersionKey,
      programSlug: contract.canonicalProgramSlug,
      occupation: contract.standard.occupationTitle,
      rapidsCode: contract.standard.rapidsCode,
      approach: contract.standard.approach,
      competencyCount: contract.completion.competencyCount,
      rtiHours: contract.completion.requiredRtiHours,
      fixedOjlCompletionHours: contract.completion.fixedOjlCompletionHours,
      mentorRatio: contract.standard.apprenticeToMentorRatio,
      probationaryHours: contract.standard.probationaryHours,
      baselineStartingHourlyRate: contract.standard.startingHourlyRate,
      baselineWageMilestones: contract.standard.wageMilestones,
      rapidsEmployerNumber: contract.employer?.rapidsEmployerNumber || null,
      employerWageSchedule: contract.employer?.wageSchedule || null,
      activeRtiProviders: contract.rtiProviders.map((provider) => ({
        id: provider.id,
        name: provider.providerName,
      })),
    })),
    policies: [...REQUIRED_POLICIES],
    evidenceDocuments: board.documentStatuses
      .filter((document) => document.is_required)
      .map((document) => ({ id: document.document?.id, type: document.document_type }))
      .sort((a, b) => a.type.localeCompare(b.type)),
    signedAt,
  };
  const signatureData = JSON.stringify(signedPayload);
  try {
    await saveHostShopOrientation(db, {
      partnerId: board.partner.id,
      userId: user.id,
      signatureData,
      ip,
      userAgent,
    });
  } catch (error) {
    if (error instanceof HostShopOrientationRuleError)
      redirect(`/host-shop/orientation?error=${orientationRuleErrorParam(error.code)}`);
    throw error;
  }
  redirect('/host-shop/dashboard');
}

export default async function HostShopOrientationPage({
  searchParams,
}: {
  searchParams?: Promise<{ error?: string }>;
}) {
  const { user } = await requireRole(HOST_SHOP_ROLES);
  const board = await getHostShopBoard(user.id);
  const db = await requireAdminClient();
  const contracts = await loadRegisteredContracts(db, board);
  const params = searchParams ? await searchParams : {};
  const missingStandards = missingHostShopRegisteredStandards(board);
  const signerAllowed = await hostShopOrientationSignerAllowed(db, board.partner.id, user.id);
  const canSign =
    signerAllowed &&
    board.documentsComplete &&
    !hostShopOrientationDataUnavailable(board.unavailableData) &&
    board.contentAgreementSigned === true &&
    missingStandards.length === 0 &&
    Boolean(board.partner?.mou_signed) &&
    board.missingDocuments.length === 0 &&
    board.pendingDocuments.length === 0 &&
    contracts.length > 0 &&
    board.unconfiguredPrograms.length === 0;
  const orientations = contracts.map((contract) => ({
    contract,
    course: buildHostShopApprenticeshipOrientation(contract.canonicalProgramSlug),
  }));
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-widest text-amber-800">
          Welcome to your Host Shop
        </p>
        <h1 className="mt-2 text-3xl font-black">Host Shop Orientation</h1>
        <p className="mt-3 text-slate-700">
          Learn how to use your dashboard for {board.partner.name}, record supervised training, and
          review the requirements for your assigned programs.
        </p>
        <Link
          href="/host-shop/dashboard"
          className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-neutral-950 px-5 py-3 font-bold text-white"
        >
          Return to my dashboard →
        </Link>
      </header>
      <VisualDashboardOrientation audience="host-shop" compact />
      <details className="rounded-2xl border border-stone-200 bg-white p-5">
        <summary className="min-h-11 cursor-pointer text-lg font-bold">
          Required program documents and acknowledgments
        </summary>
        {missingStandards.length > 0 ? (
          <section
            role="status"
            className="mt-5 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-amber-950"
          >
            <h2 className="font-black">Elevate must finish program-standard configuration</h2>
            <p className="mt-2 text-sm leading-6">
              Your saved Host Shop application, profile, MOU, and document uploads can continue.
              Final registered-program orientation certification requires the approved signed
              Appendix A to be represented in the canonical standards registry for:{' '}
              {missingStandards.join(', ')}. Staff must resolve this configuration; you do not need
              to submit a second application.
            </p>
            <Link
              href="/host-shop/onboarding"
              className="mt-3 inline-flex min-h-11 items-center font-bold underline"
            >
              Return to your application and review checklist
            </Link>
          </section>
        ) : null}
        {params?.error ? (
          <div className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-900">
            {ORIENTATION_ERROR_MESSAGES[params.error] ||
              ORIENTATION_ERROR_MESSAGES.onboarding_requirements}
          </div>
        ) : null}
        {board.unconfiguredPrograms.length ? (
          <div
            role="alert"
            className="mt-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm font-bold text-amber-950"
          >
            Orientation cannot be certified while these hosted occupations lack an active
            registered-program standard:{' '}
            {board.unconfiguredPrograms.map((item) => item.programSlug || 'unknown').join(', ')}.
          </div>
        ) : null}

        <section className="mt-6 rounded-2xl border border-brand-blue-200 bg-brand-blue-50 p-5">
          <h2 className="font-black text-slate-950">Recruit apprentices</h2>
          <p className="mt-1 text-sm text-slate-700">
            Use the canonical application link for the occupation. Elevate handles application,
            eligibility, enrollment, placement, and workforce-funding authorization workflow.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {contracts.map((contract) => (
              <a
                key={contract.standard.rapidsCode}
                href={getApprenticeApplicationUrl(contract.canonicalProgramSlug)}
                className="inline-flex rounded-xl bg-brand-blue-700 px-4 py-2 font-black text-white"
              >
                {contract.standard.occupationTitle} application
              </a>
            ))}
          </div>
        </section>

        <div className="mt-6 space-y-8">
          {orientations.map(({ contract, course }) => (
            <section key={contract.standard.rapidsCode} className="space-y-5">
              <div className="rounded-2xl border border-cyan-200 bg-cyan-50 p-5 text-sm text-cyan-950">
                <h2 className="font-black">
                  {contract.standard.occupationTitle} · RAPIDS {contract.standard.rapidsCode}
                </h2>
                <p className="mt-1 font-semibold">
                  Sponsor {contract.sponsor.registrationNumber} ·{' '}
                  {contract.completion.competencyCount} competencies ·{' '}
                  {contract.completion.requiredRtiHours} RTI hours ·{' '}
                  {contract.standard.apprenticeToMentorRatio} supervision ·{' '}
                  {contract.standard.probationaryHours}-hour probation.
                </p>
                {contract.employer?.wageSchedule ? (
                  <p className="mt-1 font-semibold">
                    Employer RAPIDS wage schedule: $
                    {Number(contract.employer.wageSchedule.startingHourlyRate || 0).toFixed(2)}{' '}
                    start → $
                    {Number(contract.employer.wageSchedule.endingHourlyRate || 0).toFixed(2)} end.
                  </p>
                ) : (
                  <p className="mt-1 font-semibold">
                    No employer-specific RAPIDS wage schedule is stored for this occupation; the
                    registered baseline and applicable wage law still apply.
                  </p>
                )}
                <p className="mt-1 font-semibold">
                  Active RTI providers recorded: {contract.rtiProviders.length}.
                </p>
              </div>
              {course.modules.map((courseModule) => (
                <section
                  key={`${contract.standard.rapidsCode}:${courseModule.slug}`}
                  className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"
                >
                  <h2 className="text-xl font-black text-slate-950">{courseModule.title}</h2>
                  <div className="mt-4 space-y-5">
                    {courseModule.lessons.map((courseLesson) => (
                      <article key={courseLesson.slug}>
                        <h3 className="font-black text-slate-900">{courseLesson.title}</h3>
                        <div
                          className="prose prose-slate mt-2 max-w-none"
                          dangerouslySetInnerHTML={{
                            __html: courseLesson.renderedHtml || courseLesson.content || '',
                          }}
                        />
                      </article>
                    ))}
                  </div>
                </section>
              ))}
            </section>
          ))}
        </div>

        <form
          action={completeOrientation}
          className="mt-6 rounded-2xl border-2 border-amber-300 bg-amber-50 p-5"
        >
          <div className="flex gap-3">
            <ShieldCheck className="mt-1 h-6 w-6 shrink-0 text-amber-800" />
            <div className="w-full">
              <h2 className="font-black text-amber-950">
                Required registered-program acknowledgment and electronic signature
              </h2>
              {!signerAllowed && (
                <p role="alert" className="mt-3 font-bold">
                  An authorized shop owner or partner administrator must sign from their own
                  account. Admin preview cannot sign for a shop.
                </p>
              )}
              <div className="mt-4 space-y-3 text-sm font-semibold text-amber-950">
                <label className="flex gap-2">
                  <input required type="checkbox" name="registered-standard-source-of-truth" /> I
                  understand each approved registered-program standard is the source of truth for
                  the occupation being hosted.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="competency-based-progression" /> I
                  understand competency progress must be verified against the active occupation
                  standard, not a generic hour percentage.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="required-rti" /> I understand verified RTI
                  is separate from LMS lesson completion and must satisfy the active occupation
                  requirement.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="mentor-ratio" /> I will maintain the
                  registered apprentice-to-mentor ratio for each hosted occupation.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="probation" /> I understand probation
                  requirements are occupation-standard requirements.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="progressive-wage-schedule" /> I will follow
                  the applicable registered employer wage schedule, occupation baseline, and any
                  higher wage required by law.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="paid-worker" /> I understand apprentices are
                  paid workers and payroll evidence must support compensation.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="no-revenue-guarantee" /> I understand
                  apprenticeship participation does not guarantee shop revenue or profit.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="truthful-ojl" /> I will approve only time,
                  OJL activity, and competencies that are accurate and supported.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="geofence-integrity" /> I will not falsify or
                  bypass geofence, timeclock, attendance, or location records.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="wioa-authorization-required" /> I understand
                  WIOA/WorkOne funding or OJT reimbursement requires workforce authorization before
                  it is treated as funded.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="no-double-billing" /> I will not submit the
                  same allowable cost for reimbursement from multiple funding sources.
                </label>
                <label className="flex gap-2">
                  <input required type="checkbox" name="transfer-credit-sponsor-approval" /> I
                  understand the shop cannot promise or award transfer credit; sponsor/jurisdiction
                  review controls official credit.
                </label>
              </div>
              <label className="mt-5 block text-sm font-black text-amber-950">
                Electronic signature — type your account name exactly
                <input
                  name="signerName"
                  required
                  className="mt-2 min-h-11 w-full rounded-xl border border-amber-400 bg-white px-3 text-slate-950"
                />
              </label>
              <button
                type="submit"
                disabled={!canSign}
                className="mt-5 min-h-12 rounded-xl bg-amber-800 px-5 py-3 font-black text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                Electronically sign and unlock Host Shop dashboard
              </button>
              {!canSign ? (
                <p className="mt-3 text-sm font-bold text-amber-950">
                  The electronically signed MOU, required evidence, and active registered standards
                  for all hosted occupations must be complete before final orientation signature.
                </p>
              ) : null}
            </div>
          </div>
        </form>

        {board.partner?.onboarding_completed ? (
          <div className="mt-6">
            <Link
              href="/host-shop/dashboard"
              className="inline-flex rounded-xl bg-brand-green-700 px-4 py-2 font-black text-white"
            >
              Return to Host Shop dashboard
            </Link>
          </div>
        ) : null}
      </details>
    </main>
  );
}
