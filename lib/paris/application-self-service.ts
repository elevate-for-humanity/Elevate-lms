import type { SupabaseClient } from '@supabase/supabase-js';
import { learnerDocumentApplies } from '@/lib/apprenticeship/document-checklist';
import { isWorkforceAgencyFunding } from '@/lib/billing/learner-billing-requirement';
import { requireSavedRow, requireQuerySuccess } from './database-receipt';

export type ParisApplicationDecision = {
  applicationId: string;
  currentStatus: string;
  decidedStatus: string;
  progress: number;
  complete: boolean;
  approved: boolean;
  missing: string[];
  pendingReview: string[];
  completed: string[];
  nextAction: string;
  changed: boolean;
  workOne: {
    applicable: boolean;
    visited: boolean | null;
    processCompleted: boolean | null;
    voucherApproved: boolean;
    nextQuestion: string | null;
  };
};

const FINAL_STATUSES = new Set(['approved', 'denied', 'withdrawn', 'closed', 'enrolled']);
const APPROVED_DOCUMENT_STATES = new Set(['approved', 'accepted', 'verified']);

function present(value: unknown) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

function normalizeFunding(app: Record<string, any>) {
  return String(app.funding_source || app.requested_funding_source || app.funding_type || '').toLowerCase();
}

function isExternallyFunded(app: Record<string, any>) {
  const value = normalizeFunding(app);
  return ['wioa', 'workone', 'workforce', 'wrp', 'workforce_ready_grant', 'employer', 'sponsor'].some((key) => value.includes(key));
}

function isWorkOnePath(app: Record<string, any>) {
  const value = normalizeFunding(app);
  return ['wioa', 'workone', 'workforce', 'wrp', 'workforce_ready_grant'].some((key) => value.includes(key));
}

function getWorkOneState(app: Record<string, any>) {
  const metadata = app.metadata || {};
  const paris = metadata.paris || {};
  const funding = paris.funding || {};
  const visited = typeof funding.workone_visited === 'boolean'
    ? funding.workone_visited
    : typeof app.has_workone_appointment === 'boolean'
      ? app.has_workone_appointment
      : null;
  const processCompleted = typeof funding.workone_process_completed === 'boolean'
    ? funding.workone_process_completed
    : null;
  const voucherApproved = app.has_workone_approval === true || app.funding_verified === true || funding.voucher_approved === true;

  let nextQuestion: string | null = null;
  if (visited !== true) {
    nextQuestion = 'Have you been to WorkOne yet?';
  } else if (processCompleted !== true) {
    nextQuestion = 'Have you completed the WorkOne eligibility and intake process?';
  } else if (!voucherApproved) {
    nextQuestion = 'Have you been approved for a training voucher or received written funding authorization?';
  }

  return { applicable: isWorkOnePath(app), visited, processCompleted, voucherApproved, nextQuestion };
}

export async function evaluateAndAdvanceApplication(
  supabase: SupabaseClient,
  application: Record<string, any>,
  actorId?: string | null,
): Promise<ParisApplicationDecision> {
  const missing: string[] = [];
  const pendingReview: string[] = [];
  const completed: string[] = [];

  const requiredIdentity: Array<[string, string]> = [
    ['first_name', 'First name'],
    ['last_name', 'Last name'],
    ['email', 'Email'],
    ['phone', 'Phone'],
    ['program_id', 'Program selection'],
  ];

  for (const [field, label] of requiredIdentity) {
    if (present(application[field])) completed.push(label);
    else missing.push(label);
  }

  const { data: requirements, error: requirementsError } = await supabase
    .from('document_requirements')
    .select('id, program_id, document_type, name, required, is_required, due_stage')
    .or(`program_id.eq.${application.program_id},program_id.is.null`)
    .eq('role', 'student');
  requireQuerySuccess({error: requirementsError}, 'read_application_requirements');

  const scope = {
    programSlug: application.program_slug,
    fundingDocumentsApply: isWorkforceAgencyFunding(normalizeFunding(application)),
  };
  const requiredDocuments = (requirements || []).filter((row) =>
    row.required !== false && row.is_required !== false &&
    learnerDocumentApplies(row.document_type, scope) &&
    // Program-specific admissions can require evidence. Generic records
    // assigned to later enrollment stages are not application blockers.
    (row.program_id || !row.due_stage || row.due_stage === 'application'),
  );
  const { data: documents, error: documentsError } = await supabase
    .from('documents')
    .select('id, document_type, requirement_id, status, verification_status, verified, reviewed_at, verified_at')
    .eq('application_id', application.id);
  requireQuerySuccess({error: documentsError}, 'read_application_documents');

  for (const req of requiredDocuments) {
    const doc = (documents || []).find((candidate: any) =>
      candidate.requirement_id === req.id || candidate.document_type === req.document_type,
    );
    const label = req.name || req.document_type;
    if (!doc) {
      missing.push(`${label} document`);
      continue;
    }
    const accepted = doc.verified === true || APPROVED_DOCUMENT_STATES.has(String(doc.verification_status || '').toLowerCase()) || APPROVED_DOCUMENT_STATES.has(String(doc.status || '').toLowerCase());
    if (accepted) completed.push(`${label} document`);
    else pendingReview.push(`${label} document review`);
  }

  const { data: signatures, error: signaturesError } = await supabase
    .from('signatures')
    .select('id, status, signed_at, document_type')
    .eq('user_id', application.user_id)
    .not('signed_at', 'is', null);
  requireQuerySuccess({error: signaturesError}, 'read_application_signatures');

  if ((signatures || []).length > 0) completed.push('Required signature');
  else missing.push('Required signature');

  const funding = normalizeFunding(application);
  const workOne = getWorkOneState(application);
  if (!funding) {
    missing.push('Funding or payment pathway');
  } else if (workOne.applicable) {
    if (workOne.visited !== true) {
      missing.push('WorkOne visit');
    } else {
      completed.push('WorkOne visit');
      if (workOne.processCompleted !== true) {
        missing.push('WorkOne eligibility/intake process');
      } else {
        completed.push('WorkOne eligibility/intake process');
        if (workOne.voucherApproved) completed.push('WorkOne voucher/funding authorization');
        else pendingReview.push('WorkOne voucher/funding authorization');
      }
    }
  } else if (isExternallyFunded(application)) {
    if (application.funding_verified === true) completed.push('Funding authorization');
    else pendingReview.push('External funding authorization');
  } else {
    completed.push('Funding or payment pathway');
  }

  const claimedHours = Number(application.transfer_hours_claimed || 0);
  if (claimedHours > 0) {
    const verifiedHours = Number(application.transfer_hours_verified || 0);
    if (application.transfer_hours_verified_at && verifiedHours >= 0) completed.push('Transfer hours verification');
    else pendingReview.push('Transfer hours sponsor verification');
  }

  const total = Math.max(1, completed.length + missing.length + pendingReview.length);
  const progress = Math.round((completed.length / total) * 100);
  const complete = missing.length === 0 && pendingReview.length === 0;

  let decidedStatus = String(application.status || 'started');
  if (!FINAL_STATUSES.has(decidedStatus)) {
    if (missing.some((item) => item.toLowerCase().includes('document'))) decidedStatus = 'awaiting_documents';
    else if (missing.length > 0) decidedStatus = 'in_progress';
    else decidedStatus = 'under_review';
  }

  const changed = decidedStatus !== application.status;
  const now = new Date().toISOString();
  const metadata = {
    ...(application.metadata || {}),
    paris: {
      ...((application.metadata || {}).paris || {}),
      last_evaluated_at: now,
      progress,
      missing,
      pending_review: pendingReview,
      decision: decidedStatus,
      requirements_satisfied: complete,
      requires_authorized_review: complete && decidedStatus !== 'approved',
    },
  };

  if (changed) {
    const saved = await supabase
      .from('applications')
      .update({ status: decidedStatus, metadata, updated_at: now })
      .eq('id', application.id).select('id').single();
    requireSavedRow(saved, 'save_application_decision');

    const event = await supabase.from('application_state_events').insert({
      application_type: application.application_type || 'student',
      application_id: application.id,
      from_state: application.status || null,
      to_state: decidedStatus,
      actor_id: actorId || null,
      actor_role: 'paris',
      reason: 'PARIS self-service requirements evaluation',
      metadata: { progress, missing, pendingReview, complete, requiresAuthorizedReview: complete && decidedStatus !== 'approved', source: 'paris_self_service' },
    });
    requireQuerySuccess(event, 'record_application_decision');
  } else {
    const saved = await supabase.from('applications').update({ metadata, updated_at: now }).eq('id', application.id).select('id').single();
    requireSavedRow(saved, 'save_application_evaluation');
  }

  const nextAction = workOne.applicable && workOne.nextQuestion
    ? workOne.nextQuestion
    : missing[0]
      ? `Complete: ${missing[0]}`
      : pendingReview[0]
        ? `Waiting for: ${pendingReview[0]}`
        : decidedStatus === 'approved'
          ? 'Application has been approved.'
          : complete
            ? 'Application requirements are satisfied and ready for authorized review.'
            : 'Continue application.';

  return {
    applicationId: application.id,
    currentStatus: String(application.status || 'started'),
    decidedStatus,
    progress,
    complete,
    approved: decidedStatus === 'approved',
    missing,
    pendingReview,
    completed,
    nextAction,
    changed,
    workOne,
  };
}

export async function getCurrentApplicantApplication(supabase: SupabaseClient, userId: string) {
  const { data, error } = await supabase
    .from('applications')
    .select('*')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  requireQuerySuccess({error}, 'read_current_application');
  return data || null;
}

export async function saveWorkOneAnswer(
  supabase: SupabaseClient,
  application: Record<string, any>,
  field: 'workone_visited' | 'workone_process_completed' | 'voucher_approved',
  value: boolean,
  actorId?: string | null,
) {
  const now = new Date().toISOString();
  const previousMetadata = application.metadata || {};
  const previousParis = previousMetadata.paris || {};
  const previousFunding = previousParis.funding || {};
  const metadata = {
    ...previousMetadata,
    paris: {
      ...previousParis,
      funding: {
        ...previousFunding,
        [field]: value,
        [`${field}_confirmed_at`]: now,
      },
    },
  };

  const update: Record<string, any> = { metadata, updated_at: now };
  if (field === 'workone_visited') update.has_workone_appointment = value;
  if (field === 'voucher_approved' && value) update.has_workone_approval = true;

  const saved = await supabase.from('applications').update(update).eq('id', application.id).select('id').single();
  requireSavedRow(saved, 'save_workone_answer');
  const event = await supabase.from('application_state_events').insert({
    application_type: application.application_type || 'student',
    application_id: application.id,
    from_state: application.status || null,
    to_state: application.status || 'in_progress',
    actor_id: actorId || null,
    actor_role: 'applicant',
    reason: `Applicant confirmed ${field}`,
    metadata: { field, value, source: 'paris_interview' },
  });
  requireQuerySuccess(event, 'record_workone_answer');

  return { ...application, ...update };
}
