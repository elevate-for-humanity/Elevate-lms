import { readHoursPages } from '@/lib/apprenticeship/admin-hours';
import { recordedHours } from '@/lib/apprenticeship/recorded-hours';
import type { SupabaseClient } from '@/lib/supabase';

/**
 * OJL and RTI are separate compliance buckets for Registered Apprenticeship.
 * They must NEVER be summed into a single "total" for apprenticeship completion.
 *
 * OJL bucket: ojl, host_shop, timeclock, manual (all on-the-job work)
 * RTI bucket: rti, in_state_barber_school, continuing_education (classroom/theory)
 * Transfer:   out_of_state_school, out_of_state_license (categorized per entry)
 * Also includes approved hour_transfer_requests
 */

// Which source_types count as OJL (On-the-Job Learning)
const OJL_SOURCE_TYPES = new Set(['ojl', 'host_shop', 'timeclock', 'manual']);

// Which source_types count as RTI (Related Technical Instruction)
const RTI_SOURCE_TYPES = new Set(['rti', 'in_state_barber_school', 'continuing_education']);

export interface ApprovedHours {
  ojl: number;
  rti: number;
  transferredOjl: number;
  transferredRti: number;
}

/**
 * Returns approved hours for a user, split into OJL and RTI buckets.
 * Uses accepted_hours when available (employer may adjust), falls back to hours_claimed.
 * Only counts status = 'approved' or 'locked'.
 *
 * Also includes approved transfer requests from hour_transfer_requests table.
 * Transfer hours are classified by source_type:
 * - in_state_barber_school -> RTI
 * - out_of_state_school, out_of_state_license -> defaults to OJL unless specified
 */
export async function getApprovedHoursByType(
  db: SupabaseClient,
  userId: string,
  programSlug?: string,
  enrollmentId?: string,
): Promise<ApprovedHours> {
  // hour_entries is the canonical source — includes both student-logged
  // and admin-entered hours. apprenticeship_hours is a legacy/parallel
  // table that may contain duplicates; do NOT sum both.
  const data = await readHoursPages<any>((from, to) => {
    let query = db.from('hour_entries')
      .select('id,hours_claimed,accepted_hours,source_type,category')
      .eq('user_id', userId)
      .in('status', ['approved', 'verified', 'accepted', 'complete', 'completed', 'locked']);
    if (programSlug) query = query.eq('program_slug', programSlug);
    return query.order('id').range(from, to);
  });

  let ojl = 0;
  let rti = 0;

  for (const row of data) {
    if (row.category === 'transfer') continue;
    const hrs = recordedHours(row);

    if (OJL_SOURCE_TYPES.has(row.source_type)) {
      ojl += hrs;
    } else if (RTI_SOURCE_TYPES.has(row.source_type)) {
      rti += hrs;
    } else if (
      row.source_type === 'out_of_state_school' ||
      row.source_type === 'out_of_state_license'
    ) {
      if (row.category === 'rti') {
        rti += hrs;
      } else {
        ojl += hrs;
      }
    }
  }

  let transferredOjl = 0;
  let transferredRti = 0;
  // The enrollment snapshot and the request ledgers can describe the same credit.
  // Never sum them. Only accept an explicit, owned enrollment for transfer credit.
  if (enrollmentId && programSlug) {
    const {data: enrollment, error} = await db.from('program_enrollments')
      .select('id,user_id,student_id,transfer_hours,transfer_hours_verified')
      .eq('id', enrollmentId).eq('program_slug', programSlug).maybeSingle();
    if (error) throw error;
    if (!enrollment || (enrollment.user_id ?? enrollment.student_id) !== userId) {
      throw new Error('Transfer enrollment mismatch');
    }
    if (enrollment.transfer_hours_verified === true) {
      transferredOjl = recordedHours({hours: enrollment.transfer_hours});
    } else {
      const approvals = await readHoursPages<any>((from, to) => db.from('transfer_hour_requests')
        .select('id,hours_requested,hours_approved,reviewer_id,reviewed_at')
        .eq('student_id', userId).eq('enrollment_id', enrollmentId).eq('status', 'approved')
        .order('id').range(from,to));
      if (approvals.length) {
        for (const row of approvals) {
          const credit = recordedHours({hours: row.hours_approved});
          if (row.reviewer_id && row.reviewed_at && credit <= Number(row.hours_requested)) transferredOjl += credit;
        }
      } else {
        const active = await db.from('apprentices').select('id')
          .eq('user_id', userId).eq('enrollment_id', enrollmentId).eq('status','active').maybeSingle();
        if (active.error) throw active.error;
        if (active.data?.id) {
          const legacy = await readHoursPages<any>((from,to) => db.from('hour_transfer_requests')
            .select('id,hours_accepted,source_type,evaluation_decision')
            .eq('apprentice_id',active.data.id).in('status',['approved','partial','evaluated'])
            .order('id').range(from,to));
          for (const row of legacy) {
            if (['denied','rejected'].includes(row.evaluation_decision)) continue;
            const credit = recordedHours({hours:row.hours_accepted});
            if (row.source_type === 'in_state_barber_school') transferredRti += credit;
            else if (['out_of_state_school','out_of_state_license','ojl','host_shop'].includes(row.source_type)) transferredOjl += credit;
          }
        }
      }
    }
  }
  return { ojl, rti, transferredOjl, transferredRti };
}

export interface EligibilityResult {
  eligible: boolean;
  blockingReasons: string[];
  evidence: {
    approvedHours: ApprovedHours;
    minOjlHours: number;
    minRtiHours: number;
  };
}

/**
 * Checks whether a user meets the separate OJL and RTI hour minimums
 * for an apprenticeship credential. OJL and RTI are independent gates —
 * neither can substitute for the other.
 */
export async function checkApprenticeshipEligibility(
  db: SupabaseClient,
  userId: string,
  program: {
    min_ojl_hours: number | null;
    min_rti_hours: number | null;
    slug?: string;
    enrollmentId?: string;
  },
): Promise<EligibilityResult> {
  const hours = await getApprovedHoursByType(db, userId, program.slug, program.enrollmentId);
  const ojlCredit = hours.ojl + hours.transferredOjl;
  const rtiCredit = hours.rti + hours.transferredRti;

  const minOjl = program.min_ojl_hours || 0;
  const minRti = program.min_rti_hours || 0;

  const reasons: string[] = [];

  if (minOjl > 0 && ojlCredit < minOjl) {
    reasons.push(`OJL hours: ${ojlCredit} of ${minOjl} required (${minOjl - ojlCredit} remaining)`);
  }

  if (minRti > 0 && rtiCredit < minRti) {
    reasons.push(`RTI hours: ${rtiCredit} of ${minRti} required (${minRti - rtiCredit} remaining)`);
  }

  return {
    eligible: reasons.length === 0,
    blockingReasons: reasons,
    evidence: {
      approvedHours: hours,
      minOjlHours: minOjl,
      minRtiHours: minRti,
    },
  };
}
