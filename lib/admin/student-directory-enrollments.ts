import type { SupabaseClient } from '@supabase/supabase-js';
import { LEARNER_ROSTER_ROLES } from '@/lib/program-holder/roster-eligibility';
export async function loadStudentDirectoryProfiles(db: SupabaseClient, signal?: AbortSignal) {
  const profiles = [];
  for (let offset = 0; ; offset += 500) {
    let query = db
      .from('profiles')
      .select('id, full_name, first_name, last_name, email, phone, created_at, role')
      .in('role', [...LEARNER_ROSTER_ROLES])
      .like('email', '%@%')
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + 499);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) throw new Error('STUDENT_DIRECTORY_UNAVAILABLE');
    profiles.push(...(data ?? []));
    if ((data ?? []).length < 500) break;
  }
  return profiles;
}

/**
 * Dashboard variant of the directory load (Dec 7, 2026): each page gets a
 * fresh abort signal (one slow page cannot consume the whole budget), and a
 * mid-load failure returns the profiles accumulated so far WITH the error
 * attached, instead of throwing away every row. The Students section page
 * keeps the strict loader above — same query, same population, so the two
 * surfaces agree by construction whenever both complete.
 */
export async function loadStudentDirectoryProfilesPartial(
  db: SupabaseClient,
  pageTimeoutMs = 8_000,
): Promise<{ profiles: any[]; error: unknown }> {
  const profiles: any[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db
      .from('profiles')
      .select('id, full_name, first_name, last_name, email, phone, created_at, role')
      .in('role', [...LEARNER_ROSTER_ROLES])
      .like('email', '%@%')
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + 499)
      .abortSignal(AbortSignal.timeout(pageTimeoutMs));
    if (error) return { profiles, error };
    profiles.push(...(data ?? []));
    if ((data ?? []).length < 500) return { profiles, error: null };
  }
}

export async function loadStudentDirectory(db: SupabaseClient) {
  const profiles = await loadStudentDirectoryProfiles(db);
  // Keep concurrency bounded while avoiding two network round trips in series
  // for every 100 learners. The two lookups are disjoint.
  const enrollments = [];
  for (let start = 0; start < profiles.length; start += 100) {
    const ids = profiles.slice(start, start + 100).map((profile) => profile.id);
    const readKey = async (key: 'user_id' | 'student_id') => {
      const rows = [];
      for (let offset = 0; ; offset += 500) {
        let query = db
          .from('program_enrollments')
          .select(
            'id,user_id,student_id,status,enrollment_state,access_granted_at,program_slug,revoked_at,suspended_at,cancelled_at,paused_at,enrolled_at',
          )
          .in(key, ids)
          .order('enrolled_at', { ascending: false })
          .order('id', { ascending: true })
          .range(offset, offset + 499);
        if (key === 'student_id') query = query.is('user_id', null);
        const { data, error } = await query;
        if (error) throw new Error('STUDENT_ENROLLMENTS_UNAVAILABLE');
        rows.push(...(data ?? []));
        if ((data ?? []).length < 500) break;
      }
      return rows;
    };
    const [current, legacy] = await Promise.all([readKey('user_id'), readKey('student_id')]);
    enrollments.push(...current, ...legacy);
  }
  enrollments.sort((a, b) =>
    String(b.enrolled_at ?? '').localeCompare(String(a.enrolled_at ?? '')),
  );
  return { profiles, enrollments };
}
export function directoryEnrollmentState(enrollment: {
  status?: string | null;
  enrollment_state?: string | null;
  revoked_at?: string | null;
  suspended_at?: string | null;
  cancelled_at?: string | null;
  paused_at?: string | null;
}) {
  if (enrollment.revoked_at) return 'revoked';
  if (enrollment.suspended_at) return 'suspended';
  if (enrollment.cancelled_at) return 'cancelled';
  if (enrollment.paused_at) return 'paused';
  const blocked = [
    'revoked',
    'withdrawn',
    'suspended',
    'cancelled',
    'rejected',
    'paused',
    'inactive',
  ];
  if (blocked.includes(enrollment.status ?? '')) return enrollment.status!;
  return enrollment.enrollment_state ?? enrollment.status;
}

const DIRECTORY_ACTIVE_STATES = ['active', 'enrolled', 'in_progress', 'confirmed'];

export function isDirectoryActiveEnrollment(
  enrollment: Parameters<typeof directoryEnrollmentState>[0],
) {
  return DIRECTORY_ACTIVE_STATES.includes(directoryEnrollmentState(enrollment) ?? '');
}

export function countDirectoryActiveAccess(
  enrollments: (Parameters<typeof directoryEnrollmentState>[0] & {
    user_id?: string | null;
    student_id?: string | null;
    access_granted_at?: string | null;
  })[],
  operationalStudentIds: ReadonlySet<string>,
) {
  const active = new Set<string>();
  const accessPending = new Set<string>();
  for (const enrollment of enrollments) {
    const userId = enrollment.user_id ?? enrollment.student_id;
    if (!userId || !operationalStudentIds.has(userId)) continue;
    if (!isDirectoryActiveEnrollment(enrollment)) continue;
    active.add(userId);
    if (!enrollment.access_granted_at) accessPending.add(userId);
  }
  return { activeEnrollments: active.size, accessPending: accessPending.size };
}
