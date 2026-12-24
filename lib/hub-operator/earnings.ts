import 'server-only';

import type { HubOperatorDatabase } from '@/lib/hub-operator/grants';

/**
 * "My earnings" — the operator's own pay ledger (owner-approved module,
 * Dec 24, 2026). Computed from HIS events only:
 *
 *  - Recruiting: $500 per student he recruited on a signed ESCO voucher
 *    contract (owner-ruled rate).
 *  - Program holder: $1,000 per student he trains as program holder
 *    (owner-ruled rate), displayed on the platform's holder payment
 *    structure — half up front, half on completion.
 *
 * DATA REALITY (named, not papered over): there is no recruiter-attribution
 * column and no ESCO voucher-contract signature event in the schema today.
 * The closest real events are used, and the gap is recorded in the lane
 * deliverable:
 *  - Holder entries derive from program_enrollments.program_holder_id —
 *    a real, populated attribution — with status read off the enrollment
 *    payout machine (payout_status / payout_paid_date), which is the
 *    finance side's own marking.
 *  - Recruiting entries derive from program_enrollments.assigned_staff_id
 *    (the staff member assigned to the enrollment) once a voucher has been
 *    issued (voucher_issued_date — the voucher-approval event; the
 *    enrollment's agreement_signed flag is the contract-signature proxy).
 *    Paul currently has zero rows under this attribution, so his
 *    recruiting ledger starts empty and fills as assignments + vouchers
 *    are recorded.
 *
 * Paid markings are made from Elizabeth's finance side only. The operator
 * reads this ledger; he cannot mark his own pay paid. Sync never
 * overwrites a 'paid' status or its paid_at/paid_by.
 */

export const RECRUITING_RATE_CENTS = 50_000; // $500 — owner-ruled, per signed ESCO voucher contract
export const HOLDER_RATE_CENTS = 100_000; // $1,000 — owner-ruled, per student trained as program holder

export type EarningsStatus = 'accrued' | 'payable' | 'paid';
export type EarningsKind = 'recruiting' | 'holder';

export interface EarningsHalf {
  amountCents: number;
  status: EarningsStatus;
}

export interface DerivedEarning {
  kind: EarningsKind;
  enrollmentId: string;
  studentUserId: string | null;
  studentName: string;
  eventLabel: string;
  eventDate: string;
  amountCents: number;
  status: EarningsStatus;
  upfront: EarningsHalf | null;
  completion: EarningsHalf | null;
}

interface EnrollmentRow {
  id: string;
  user_id: string | null;
  student_id: string | null;
  full_name: string | null;
  email: string | null;
  status: string | null;
  completed_at: string | null;
  completion_date: string | null;
  enrolled_at: string | null;
  start_date: string | null;
  student_start_date: string | null;
  created_at: string;
  voucher_issued_date: string | null;
  funding_source: string | null;
  funding_pathway: string | null;
  agreement_signed: boolean | null;
  payout_status: string | null;
  payout_paid_date: string | null;
}

const ENROLLMENT_FIELDS =
  'id, user_id, student_id, full_name, email, status, completed_at, completion_date, enrolled_at, start_date, student_start_date, created_at, voucher_issued_date, funding_source, funding_pathway, agreement_signed, payout_status, payout_paid_date, program_holder_id, assigned_staff_id';

function studentName(row: EnrollmentRow): string {
  return row.full_name || row.email || 'Student';
}

function payoutStatusToEarnings(payoutStatus: string | null): EarningsStatus {
  if (payoutStatus === 'paid') return 'paid';
  if (payoutStatus === 'pending' || payoutStatus === 'due' || payoutStatus === 'overdue')
    return 'payable';
  return 'accrued';
}

function isCompleted(row: EnrollmentRow): boolean {
  return row.status === 'completed' || Boolean(row.completed_at || row.completion_date);
}

/** Pure derivation for one holder enrollment (exported for tests). */
export function deriveHolderEarning(row: EnrollmentRow): DerivedEarning {
  const half = Math.floor(HOLDER_RATE_CENTS / 2);
  const payout = payoutStatusToEarnings(row.payout_status);
  const upfront: EarningsHalf = { amountCents: half, status: payout };
  const completion: EarningsHalf = {
    amountCents: HOLDER_RATE_CENTS - half,
    status: payout === 'paid' ? 'paid' : isCompleted(row) ? 'payable' : 'accrued',
  };
  const status: EarningsStatus =
    payout === 'paid' ? 'paid' : payout === 'payable' || completion.status === 'payable' ? 'payable' : 'accrued';
  return {
    kind: 'holder',
    enrollmentId: row.id,
    studentUserId: row.user_id ?? row.student_id ?? null,
    studentName: studentName(row),
    eventLabel: 'Student trained as program holder',
    eventDate: row.student_start_date ?? row.start_date ?? row.enrolled_at ?? row.created_at,
    amountCents: HOLDER_RATE_CENTS,
    status,
    upfront,
    completion,
  };
}

/**
 * Pure derivation for one recruiting candidate (exported for tests).
 * Returns null when the enrollment is not a voucher-approved recruit of
 * this operator — the attribution + voucher-approval proxy described in
 * the module header.
 */
export function deriveRecruitingEarning(
  row: EnrollmentRow,
  operatorUserId: string,
): DerivedEarning | null {
  if ((row as any).assigned_staff_id !== operatorUserId) return null;
  if (!row.voucher_issued_date) return null;
  const pathway = `${row.funding_source ?? ''} ${row.funding_pathway ?? ''}`.toUpperCase();
  const isEsco = pathway.includes('ESCO');
  return {
    kind: 'recruiting',
    enrollmentId: row.id,
    studentUserId: row.user_id ?? row.student_id ?? null,
    studentName: studentName(row),
    eventLabel: isEsco ? 'ESCO voucher approved' : 'Voucher approved',
    eventDate: row.voucher_issued_date,
    amountCents: RECRUITING_RATE_CENTS,
    status: 'accrued',
    upfront: null,
    completion: null,
  };
}

export async function loadOperatorHolderIds(
  db: HubOperatorDatabase,
  operatorUserId: string,
): Promise<string[]> {
  const { data, error } = await db
    .from('program_holders')
    .select('id')
    .eq('user_id', operatorUserId);
  if (error) throw new Error('Holder records are unavailable.');
  return (data ?? []).map((row: any) => row.id as string);
}

/**
 * Derive the operator's entries from the source events and upsert them
 * into operator_earnings_entries. A 'paid' status (and its paid_at /
 * paid_by) already on an entry is finance-side state and is preserved.
 */
export async function syncOperatorEarnings(
  db: HubOperatorDatabase,
  operatorUserId: string,
): Promise<void> {
  const holderIds = await loadOperatorHolderIds(db, operatorUserId);
  const derived: DerivedEarning[] = [];

  if (holderIds.length) {
    const { data, error } = await db
      .from('program_enrollments')
      .select(ENROLLMENT_FIELDS)
      .in('program_holder_id', holderIds);
    if (error) throw new Error('Enrollments are unavailable.');
    for (const row of (data ?? []) as EnrollmentRow[]) derived.push(deriveHolderEarning(row));
  }

  const { data: assigned, error: assignedError } = await db
    .from('program_enrollments')
    .select(ENROLLMENT_FIELDS)
    .eq('assigned_staff_id', operatorUserId)
    .not('voucher_issued_date', 'is', null);
  if (assignedError) throw new Error('Enrollments are unavailable.');
  for (const row of (assigned ?? []) as EnrollmentRow[]) {
    const entry = deriveRecruitingEarning(row, operatorUserId);
    if (entry) derived.push(entry);
  }

  if (!derived.length) return;

  const { data: existing, error: existingError } = await db
    .from('operator_earnings_entries')
    .select('kind, enrollment_id, status, paid_at, paid_by')
    .eq('operator_user_id', operatorUserId);
  if (existingError) throw new Error('Earnings ledger is unavailable.');
  const paidByKey = new Map<string, { paid_at: string | null; paid_by: string | null }>();
  for (const row of existing ?? []) {
    if (row.status === 'paid')
      paidByKey.set(`${row.kind}:${row.enrollment_id}`, { paid_at: row.paid_at, paid_by: row.paid_by });
  }

  const now = new Date().toISOString();
  const rows = derived.map((entry) => {
    const paid = paidByKey.get(`${entry.kind}:${entry.enrollmentId}`);
    return {
      operator_user_id: operatorUserId,
      kind: entry.kind,
      enrollment_id: entry.enrollmentId,
      student_user_id: entry.studentUserId,
      student_name: entry.studentName,
      event_label: entry.eventLabel,
      event_date: entry.eventDate,
      amount_cents: entry.amountCents,
      status: paid ? 'paid' : entry.status,
      paid_at: paid ? paid.paid_at : null,
      paid_by: paid ? paid.paid_by : null,
      metadata: {
        upfront: entry.upfront,
        completion: entry.completion,
      },
      updated_at: now,
    };
  });
  const { error: upsertError } = await db
    .from('operator_earnings_entries')
    .upsert(rows, { onConflict: 'operator_user_id,kind,enrollment_id' });
  if (upsertError) throw new Error('Earnings could not be synced.');
}

export interface EarningsEntry {
  id: string;
  kind: EarningsKind;
  studentName: string;
  eventLabel: string;
  eventDate: string;
  amountCents: number;
  status: EarningsStatus;
  paidAt: string | null;
  upfront: EarningsHalf | null;
  completion: EarningsHalf | null;
}

export async function loadOperatorEarnings(
  db: HubOperatorDatabase,
  operatorUserId: string,
): Promise<EarningsEntry[]> {
  const { data, error } = await db
    .from('operator_earnings_entries')
    .select('id, kind, student_name, event_label, event_date, amount_cents, status, paid_at, metadata')
    .eq('operator_user_id', operatorUserId)
    .order('event_date', { ascending: false });
  if (error) throw new Error('Earnings are unavailable.');
  return (data ?? []).map((row: any) => ({
    id: row.id,
    kind: row.kind,
    studentName: row.student_name,
    eventLabel: row.event_label,
    eventDate: row.event_date,
    amountCents: row.amount_cents,
    status: row.status,
    paidAt: row.paid_at,
    upfront: row.metadata?.upfront ?? null,
    completion: row.metadata?.completion ?? null,
  }));
}

export interface EarningsTotals {
  earnedCents: number;
  paidCents: number;
  outstandingCents: number;
}

export function computeEarningsTotals(entries: { amountCents: number; status: EarningsStatus }[]): EarningsTotals {
  const earned = entries.reduce((sum, entry) => sum + entry.amountCents, 0);
  const paid = entries
    .filter((entry) => entry.status === 'paid')
    .reduce((sum, entry) => sum + entry.amountCents, 0);
  return { earnedCents: earned, paidCents: paid, outstandingCents: earned - paid };
}

/**
 * Finance-side paid marking (Elizabeth's side only — callers must have
 * verified a grant-admin/finance role). The operator can never call this
 * on his own entries through any operator route.
 */
export async function markEarningPaid(
  db: HubOperatorDatabase,
  entryId: string,
  actorUserId: string,
): Promise<void> {
  const { data, error } = await db
    .from('operator_earnings_entries')
    .update({
      status: 'paid',
      paid_at: new Date().toISOString(),
      paid_by: actorUserId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', entryId)
    .select('id')
    .maybeSingle();
  if (error || !data) throw new Error('The earnings entry could not be marked paid.');
}
