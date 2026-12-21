import { requireAdminClient } from '@/lib/supabase/admin';

/** Live organization counts; null means the source query failed. */
export async function getOrganizationStats() {
  const db = await requireAdminClient();
  const [enrollments, completed, programs, employers] = await Promise.all([
    db.from('program_enrollments').select('id', { count: 'exact', head: true }),
    db.from('program_enrollments').select('id', { count: 'exact', head: true }).eq('status', 'completed'),
    db.from('programs').select('id', { count: 'exact', head: true }).eq('is_active', true),
    db.from('employers').select('id', { count: 'exact', head: true }),
  ]);
  const total = enrollments.error ? null : enrollments.count ?? 0;
  const done = completed.error ? null : completed.count ?? 0;
  return {
    studentsTrained: total,
    partnerEmployers: employers.error ? null : employers.count ?? 0,
    programsOffered: programs.error ? null : programs.count ?? 0,
    completionRate: total && done !== null ? Math.round((done / total) * 100) : null,
  };
}

export function formatStat(value: number | null, suffix = ''): string {
  return value === null ? 'Unavailable' : `${value.toLocaleString()}${suffix}`;
}
