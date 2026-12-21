import { createHash } from 'node:crypto';
import { paymentAddendum } from './payment-addendum';
import { completionTerms } from './completion-terms';
import { learnerProfileId } from './enrollment-identity';
import { isLearnerRosterProfile } from './roster-eligibility';
import { isHolderRecordId } from './testing-report';

const columns = 'id,program_holder_id,enrollment_id,user_id,program_id,total_payout_cents,increment_1_cents,increment_2_cents';
const conflict = (error: string) => ({ status: 409, body: { error } });
const unavailable = () => ({ status: 503, body: { error: 'Could not verify the payout records. Please retry.' } });
const eligible = ['active', 'enrolled', 'in_progress', 'confirmed', 'funded', 'completed', 'graduated'];

/**
 * Prepare a pending schedule only. No borrowing figures from tuition, no approval,
 * payment release, or mutation of existing enrollment or financial records.
 * The version shown in the preview binds learner, program, holder and signed terms.
 */
export async function preparePayoutSchedule(db: any, actor: string, input: {
  enrollment_id?: string; program_holder_id?: string; action?: string; version?: string;
}) {
  const { action, enrollment_id: enrollmentId, program_holder_id: holderId } = input ?? {};
  if (!isHolderRecordId(enrollmentId) || !isHolderRecordId(holderId) ||
      (action !== 'preview' && action !== 'prepare')) {
    return { status: 400, body: { error: 'Select an enrollment and its assigned program holder.' } };
  }
  const admin = await db.from('profiles').select('role').eq('id', actor).maybeSingle();
  if (admin.error) return unavailable();
  if (admin.data?.role !== 'admin') return { status: 403, body: { error: 'Administrator access required.' } };

  const { data: row, error } = await db.from('program_enrollments')
    .select('id,program_holder_id,program_id,user_id,student_id,status,revoked_at,payout_status,payout_paid_date')
    .eq('id', enrollmentId).eq('program_holder_id', holderId).maybeSingle();
  if (error) return unavailable();
  const learner = row && learnerProfileId(row);
  if (!learner || !row.program_id || row.revoked_at || !eligible.includes(row.status) ||
      row.payout_paid_date || !['not_triggered', 'pending', 'due', 'overdue'].includes(row.payout_status)) {
    return conflict('Verify the student, assignment and enrollment payment history.');
  }
  const readSchedule = () => db.from('payout_schedules').select(columns)
    .eq('enrollment_id', enrollmentId).maybeSingle();
  const [profile, holder, assignment, existing, prior] = await Promise.all([
    db.from('profiles').select('id,role,full_name,email').eq('id', learner).maybeSingle(),
    db.from('program_holders').select('id,user_id,mou_signed,mou_status,features').eq('id', holderId).maybeSingle(),
    db.from('program_holder_programs').select('role_in_program').eq('program_holder_id', holderId)
      .eq('program_id', row.program_id).eq('status', 'active').maybeSingle(),
    readSchedule(),
    db.from('program_holder_payout_transactions').select('id').eq('enrollment_id', enrollmentId).limit(1),
  ]);
  if ([profile, holder, assignment, existing, prior].some(r => r.error)) return unavailable();
  const h = holder.data;
  if (!profile.data || !isLearnerRosterProfile(profile.data) || !h?.user_id ||
      !['owner', 'primary', 'training_provider'].includes(assignment.data?.role_in_program)) {
    return conflict('Verify the learner and the assigned training provider for this program.');
  }
  if (!h.mou_signed || !['signed', 'fully_executed', 'countersigned'].includes(h.mou_status)) {
    return conflict('The current signed program holder agreement is required.');
  }
  const features = h.features;
  const review = features?.student_payment_review;
  if (!Array.isArray(prior.data) || prior.data.length ||
      (review && (!Array.isArray(review.students) ||
        review.students.some((s: any) => !s?.enrollment_id || s.enrollment_id === enrollmentId)))) {
    return conflict('Reconcile existing provider or manual payment records before preparing a schedule.');
  }
  const addendum = paymentAddendum(features, holderId);
  const terms = completionTerms(features);
  if (!terms || terms.first === undefined || terms.second === undefined || terms.first <= 0 ||
      terms.total > 2147483647 || features?.qa_e2e === true ||
      (!addendum && (features?.payment_addendum || !features?.compensation_terms ||
       !['active', 'signed', 'fully_executed'].includes(features.compensation_terms.effective_status)))) {
    return conflict('The signed agreement must specify both installment amounts and the total.');
  }
  if (addendum) {
    const signature = await db.from('license_agreement_acceptances').select('id')
      .eq('user_id', h.user_id).eq('agreement_type', 'program_holder_mou')
      .eq('document_version', addendum.version).limit(1);
    if (signature.error) return unavailable();
    if (!signature.data?.length) return conflict('The current payment addendum needs a matching signature.');
  }
  const amounts = {
    total_payout_cents: terms.total, increment_1_cents: terms.first, increment_2_cents: terms.second,
  };
  const values = {
    program_holder_id: holderId, enrollment_id: enrollmentId, user_id: learner,
    program_id: row.program_id, ...amounts,
  };
  const version = createHash('sha256').update(JSON.stringify([
    values, h.user_id, addendum?.version ?? features.compensation_terms,
  ])).digest('hex');
  const reconcile = (schedule: any) =>
    schedule && Object.entries(values).every(([key, value]) => schedule[key] === value)
      ? { status: 200, body: { existing: true, schedule_id: schedule.id, ...amounts } }
      : conflict('A different student schedule already exists. No records were replaced.');
  if (existing.data) return reconcile(existing.data);
  if (action === 'preview') return { status: 200, body: { version, ...amounts } };
  if (input.version !== version) return conflict('The assignment or signed terms changed. Review the schedule again.');

  // Plain INSERT. The unique holder/learner constraint serializes concurrent requests.
  const saved = await db.from('payout_schedules').insert({
    ...values, increment_1_status: 'pending',
    increment_2_status: terms.second > 0 ? 'pending' : 'not_applicable',
    notes: `Prepared by ${actor} from agreement snapshot ${version}.`,
  }).select(columns).single();
  if (saved.error?.code === '23505') {
    const duplicate = await readSchedule();
    return duplicate.error ? unavailable() : reconcile(duplicate.data);
  }
  if (saved.error || !saved.data?.id) return unavailable();
  return { status: 201, body: { schedule_id: saved.data.id, ...amounts } };
}
