import type { ProgramHolderContext } from '@/lib/auth/require-program-holder';
import { isLearnerRosterProfile } from './roster-eligibility';
import { learnerProfileId } from './enrollment-identity';

/**
 * One scoped directory for office messages and meeting invitations.
 *
 * Every entry is a person this holder is actually connected to, labelled
 * by kind: enrolled students (from program_enrollments, keyed by the
 * canonical learner identity — the same rule the workspace roster uses)
 * and assigned applicants who are not enrolled yet (from
 * program_holder_students). The Dec 7, 2026 sweep found this directory
 * labelling applicants as students, admitting rows with no identity
 * check at all, and duplicating people who appeared in both sources.
 */
export async function loadHolderOfficeStudents(ctx: ProgramHolderContext) {
  if (!ctx.holderId || !ctx.programIds.length) return [];
  const [enrollments, legacy] = await Promise.all([
    ctx.db
      .from('program_enrollments')
      .select('id,user_id,student_id,full_name,email,phone,program_id,status,enrollment_state')
      .eq('program_holder_id', ctx.holderId)
      .in('program_id', ctx.programIds)
      .is('revoked_at', null)
      // No narrow status allowlist: learners in non-active states
      // (suspended, withdrawn, payment required) are still this holder's
      // students and are labelled with their state, not hidden.
      .in('status', [
        'active',
        'enrolled',
        'in_progress',
        'confirmed',
        'funded',
        'completed',
        'graduated',
        'suspended',
        'withdrawn',
        'payment_required',
      ])
      .order('full_name'),
    ctx.db
      .from('program_holder_students')
      .select('id,user_id,applicant_name,applicant_email,applicant_phone,program_id')
      .eq('program_holder_id', ctx.holderId)
      .in('program_id', ctx.programIds)
      .in('status', ['applied', 'pending', 'enrolled'])
      .order('applicant_name'),
  ]);
  if (enrollments.error || legacy.error)
    throw new Error('Assigned student directory could not load.');
  const ids = [
    ...new Set(
      [
        ...(enrollments.data ?? []).map((row: any) => learnerProfileId(row)),
        ...(legacy.data ?? []).map((row: any) => row.user_id),
      ].filter(Boolean),
    ),
  ];
  const profiles = ids.length
    ? await ctx.db.from('profiles').select('id,role,email,phone,full_name').in('id', ids)
    : { data: [], error: null };
  if (profiles.error) throw new Error('Assigned student accounts could not load.');
  const people = new Map<string, any>(
    (profiles.data ?? [])
      .filter(isLearnerRosterProfile)
      .map((profile: any) => [profile.id, profile]),
  );
  const result = new Map<string, any>();
  const enrolledEmails = new Set<string>();
  for (const row of enrollments.data ?? []) {
    const userId = learnerProfileId(row);
    if (!userId) continue;
    const profile = people.get(userId);
    if (!profile) continue;
    const email = row.email || profile.email || null;
    if (email) enrolledEmails.add(String(email).trim().toLowerCase());
    result.set(userId, {
      id: `enrollment:${row.id}`,
      enrollment_id: row.id,
      user_id: userId,
      kind: 'student',
      status: row.enrollment_state || row.status || null,
      applicant_name: row.full_name || profile.full_name || 'Student',
      applicant_email: email,
      applicant_phone: row.phone || profile.phone || null,
    });
  }
  const applicantEmails = new Set<string>();
  for (const row of legacy.data ?? []) {
    if (row.user_id) {
      // A linked applicant must pass the same profile eligibility check
      // as an enrolled student, and an enrolled record wins over the
      // applicant row for the same person.
      if (!people.has(row.user_id) || result.has(row.user_id)) continue;
      const profile = people.get(row.user_id);
      const email = row.applicant_email || profile.email || null;
      if (email) applicantEmails.add(String(email).trim().toLowerCase());
      result.set(row.user_id, {
        ...row,
        enrollment_id: null,
        kind: 'applicant',
        applicant_email: email,
        applicant_phone: row.applicant_phone || profile.phone || null,
      });
      continue;
    }
    // Unlinked applicant rows carry no profile to verify. They stay in
    // the directory as assigned applicants, but never as a second copy
    // of someone who is already enrolled (or already listed) under the
    // same email.
    const email = String(row.applicant_email || '').trim().toLowerCase();
    if (email && (enrolledEmails.has(email) || applicantEmails.has(email))) continue;
    if (email) applicantEmails.add(email);
    result.set(row.id, { ...row, enrollment_id: null, kind: 'applicant' });
  }
  return [...result.values()];
}
