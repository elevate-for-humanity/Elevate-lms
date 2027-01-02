import type { SupabaseClient } from '@/lib/supabase';

export interface DashboardKpis {
  activeEnrollments: number;
  submittedApplications: number;
  completedPrograms: number;
  placedStudents: number;
  pendingPayrollAmount: number;
  finance: {
    pendingPayrollCount: number;
    pendingPayrollAmount: number;
    approvedPayrollAmount: number;
    paidPayrollAmount: number;
  };
}

export async function getKpis(db: SupabaseClient): Promise<DashboardKpis> {
  const [activeEnrollments, submittedApplications, completedPrograms, placedStudents, payroll] =
    await Promise.all([
      db
        .from('program_enrollments')
        .select('id', { count: 'exact', head: true })
        .eq('enrollment_state', 'active'),

      // applications has no stage column — use status
      db.from('applications').select('id', { count: 'exact', head: true }).eq('status', 'submitted'),

      db
        .from('program_enrollments')
        .select('id', { count: 'exact', head: true })
        .eq('enrollment_state', 'completed'),

      // Placements live in apprentice_placements (every row is a placed
      // apprentice). The legacy `placements` table this counted before is
      // empty and unread elsewhere, so the KPI read 0 forever
      // (fix program J-18, Dec 30 2026).
      db
        .from('apprentice_placements')
        .select('id', { count: 'exact', head: true }),

      db
        .from('payroll_records')
        .select('status, amount')
        .in('status', ['pending', 'approved', 'paid']),
    ]);

  const payrollRows = payroll.data ?? [];
  const pending = payrollRows.filter((r) => r.status === 'pending');
  const approved = payrollRows.filter((r) => r.status === 'approved');
  const paid = payrollRows.filter((r) => r.status === 'paid');
  const sum = (rows: typeof payrollRows) => rows.reduce((acc, r) => acc + (r.amount ?? 0), 0);

  return {
    activeEnrollments: activeEnrollments.count ?? 0,
    submittedApplications: submittedApplications.count ?? 0,
    completedPrograms: completedPrograms.count ?? 0,
    placedStudents: placedStudents.count ?? 0,
    pendingPayrollAmount: sum(pending),
    finance: {
      pendingPayrollCount: pending.length,
      pendingPayrollAmount: sum(pending),
      approvedPayrollAmount: sum(approved),
      paidPayrollAmount: sum(paid),
    },
  };
}
