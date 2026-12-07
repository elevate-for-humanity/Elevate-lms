/**
 * Canonical apprenticeship hours math — one computation shared by the
 * apprentice timeclock, the apprentice hours page, and any other surface
 * that reports credited hours.
 *
 * Before this module existed, the timeclock context API summed approved
 * OJL entries only (dropping verified transfer credit) and returned the
 * raw floating-point sum, which the timeclock page printed verbatim
 * ("1199.0299999999997/2000"), while /apprentice/hours computed a
 * different, transfer-inclusive total. Credited hours are now always:
 * approved OJL hours + verified transfer hours, rounded to 2 decimals.
 */

export function roundHours(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/** Display form: rounded to 2 decimals with trailing zeros trimmed ("1,548.54", "260", "0.5"). */
export function formatHours(value: number): string {
  const rounded = roundHours(value);
  return rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

export function verifiedTransferHours(hours?: number | null, verified?: boolean | null) {
  return verified === true && Number.isFinite(Number(hours)) ? Math.max(0, Number(hours)) : 0;
}

/** Source types that count as on-the-job learning in hour_entries. */
export const OJL_SOURCE_TYPES = ['ojl', 'host_shop', 'timeclock', 'manual'] as const;

/**
 * Approved OJL hours from hour_entries rows — the exact computation the
 * apprentice hours-summary API performs (status 'approved', OJL source
 * types, accepted_hours falling back to hours_claimed). The admin
 * Apprenticeships list previously summed a different ledger
 * (progress_entries via a separate model) against the RTI figure stored
 * on the enrollment row, producing "1549.03/260h" for an apprentice whose
 * portal reads 1,548.54 of 2,000 — same rows, two answers (Dec 7, 2026).
 */
export function approvedOjlHoursFromEntries(
  entries: Array<{
    user_id?: string | null;
    program_slug?: string | null;
    status?: string | null;
    source_type?: string | null;
    accepted_hours?: number | string | null;
    hours_claimed?: number | string | null;
  }>,
  userId: string,
  programSlug: string | undefined,
): number {
  if (!programSlug) return 0;
  return roundHours(
    entries
      .filter(
        (entry) =>
          entry.user_id === userId &&
          entry.program_slug?.toLowerCase() === programSlug.toLowerCase() &&
          entry.status === 'approved' &&
          OJL_SOURCE_TYPES.includes((entry.source_type ?? '') as (typeof OJL_SOURCE_TYPES)[number]),
      )
      .reduce((sum, entry) => sum + (Number(entry.accepted_hours ?? entry.hours_claimed) || 0), 0),
  );
}

export function creditedHoursTotal(input: {
  approvedOjlHours: number;
  transferHours?: number | null;
  transferHoursVerified?: boolean | null;
}): number {
  return roundHours(Math.max(0, Number(input.approvedOjlHours) || 0) +
    verifiedTransferHours(input.transferHours, input.transferHoursVerified));
}

const ENTRY_SOURCE_LABELS: Record<string, string> = {
  ojl: 'On-the-job learning',
  timeclock: 'Timeclock shift',
  manual: 'Manually recorded hours',
  host_shop: 'Host shop hours',
  transfer: 'Transfer hours credit',
};

/**
 * Human label for an hour_entries row. Staff reconciliation imports store
 * machine codes in `notes` (e.g. "VERIFIED_WEEK_RECON_20261016…",
 * "ADMIN-HOURS-2026-10-04-JORDAN-40"); apprentices must never see those.
 * Free-text notes written for humans pass through unchanged.
 */
export function hourEntryLabel(row: {
  notes?: string | null;
  source_type?: string | null;
  category?: string | null;
}): string {
  const notes = (row.notes || '').trim();
  if (/^VERIFIED_WEEK_RECON/i.test(notes)) return 'Verified weekly hours reconciliation';
  if (/^ADMIN-HOURS/i.test(notes)) return 'Hours recorded by Elevate staff';
  if (/^TRANSFER/i.test(notes)) return 'Transfer hours credit';
  const looksLikeMachineCode =
    notes.length >= 12 && /^[A-Z0-9_.\-]+$/.test(notes) && /[_.\-]/.test(notes);
  if (notes && !looksLikeMachineCode) return notes;
  const source = (row.source_type || '').toLowerCase();
  if (ENTRY_SOURCE_LABELS[source]) return ENTRY_SOURCE_LABELS[source];
  if ((row.category || '').toLowerCase() === 'transfer') return 'Transfer hours credit';
  return 'Apprenticeship work';
}
