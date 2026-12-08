import 'server-only';
import { getWorkforceWorkspace, workforceRecords } from './workspace';

const VOUCHER_FIELDS =
  'id,voucher_id,participant_name,user_id,enrollment_id,program_id,fund_stream,service_name,total_voucher_amount,payments_to_date,status,voucher_date,voucher_expire_date';
const FUNDING_FIELDS =
  'id,enrollment_id,learner_id,program_id,funding_source,status,notes,authorization_date';

function dedupeById(rows: any[]): any[] {
  const seen = new Map<string, any>();
  for (const row of rows) if (!seen.has(row.id)) seen.set(row.id, row);
  return [...seen.values()];
}

/**
 * Funding/Vouchers data for the Workforce portal (Dec 7, 2026). Reads the
 * SAME records the admin Funding page reconciles — ita_vouchers and
 * enrollment_funding_records — scoped through the workforce context
 * (platform oversight sees all; tenant/case-manager/partner scopes see
 * only their participants' records). Before this, the portal had no
 * funding surface at all: Lakayza Hawkins's $3,500 WRG voucher existed in
 * admin Funding and nowhere a workforce partner could see it.
 */
export async function getWorkforceFunding() {
  const { ctx, enrollments, userIds } = await getWorkforceWorkspace();
  const enrollmentIds = enrollments.map((row) => row.id);
  const [vouchersByUser, vouchersByEnrollment, funding] = await Promise.all([
    workforceRecords(ctx, 'ita_vouchers', VOUCHER_FIELDS, 'user_id', userIds),
    workforceRecords(ctx, 'ita_vouchers', VOUCHER_FIELDS, 'enrollment_id', enrollmentIds),
    workforceRecords(ctx, 'enrollment_funding_records', FUNDING_FIELDS, 'enrollment_id', enrollmentIds),
  ]);
  const vouchers = dedupeById([...vouchersByUser, ...vouchersByEnrollment]).sort((a, b) =>
    String(b.voucher_date ?? '').localeCompare(String(a.voucher_date ?? '')),
  );
  const totals = {
    authorized: vouchers.reduce((sum, v) => sum + Number(v.total_voucher_amount ?? 0), 0),
    paid: vouchers.reduce((sum, v) => sum + Number(v.payments_to_date ?? 0), 0),
    count: vouchers.length,
  };
  return {
    ctx,
    vouchers,
    funding,
    totals: { ...totals, outstanding: totals.authorized - totals.paid },
    referrals: ctx.referrals,
    partner: ctx.partner,
  };
}

/** Documents on the scoped participants (FAA forms, voucher paperwork,
 * uploads) from the shared documents table. There is no 'faa'
 * document_type in the system — FAA uploads land as 'other'; callers must
 * label types as stored, not invent an FAA category. */
export async function getWorkforceDocuments() {
  const { ctx, enrollments, userIds } = await getWorkforceWorkspace();
  const documents = await workforceRecords(
    ctx,
    'documents',
    'id,user_id,document_type,status,file_name,created_at,verified_at',
    'user_id',
    userIds,
  );
  const profileById = new Map(
    enrollments.map((row) => [
      (row.user_id || row.student_id) as string,
      row.profile?.full_name || row.profile?.email || 'Participant',
    ]),
  );
  return {
    ctx,
    documents: [...documents].sort((a, b) =>
      String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')),
    ),
    profileById,
    partner: ctx.partner,
  };
}
