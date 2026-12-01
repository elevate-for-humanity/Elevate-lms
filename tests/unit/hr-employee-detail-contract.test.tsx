import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
const state = vi.hoisted(() => ({ failed: '', calls: [] as string[], projections: [] as string[] }));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: async () => ({ user: { id: 'admin' }, effectiveRoles: ['admin'] }) }));
vi.mock('@/lib/admin/authorized-data-client', () => ({ getAuthorizedAdminDataClient: async () => ({ from(table: string) {
  state.calls.push(table);
  const q: Record<string, unknown> = {};
  q.select = (fields: string) => { state.projections.push(fields); return q; };
  for (const method of ['eq', 'order', 'limit']) q[method] = () => q;
  const result = (single = false) => ({ data: table === 'employees' ? { id: 'employee', first_name: 'Recorded', last_name: 'Employee', user_id: null, department_id: null, manager_id: null, hire_date: '2026-11-01', email: 'employee@example.invalid', status: 'active' } : single ? null : [], error: state.failed === table ? { message: 'Source unavailable' } : null });
  q.maybeSingle = async () => result(true);
  q.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve);
  return q;
} }) }));
vi.mock('@/apps/admin/app/hr/employees/[id]/PayRateEditor', () => ({ default: () => <p>Compensation editor</p> }));
import EmployeeDetailPage from '@/apps/admin/app/hr/employees/[id]/page';
beforeEach(() => { state.failed = ''; state.calls = []; state.projections = []; });
afterEach(cleanup);
it('renders unlinked employee identities without nonexistent FK joins or invalid empty UUID queries', async () => {
  render(await EmployeeDetailPage({ params: Promise.resolve({ id: 'employee' }) }));
  expect(screen.getByRole('heading', { name: 'Recorded Employee' })).toBeInTheDocument();
  expect(screen.getByText('employee@example.invalid')).toBeInTheDocument();
  expect(state.calls).not.toContain('payroll_profiles');
  expect(state.calls).not.toContain('time_off_requests');
  expect(state.projections.every(fields => !fields.includes('profiles('))).toBe(true);
});
it('does not hide a permission failure as a nonexistent employee', async () => {
  state.failed = 'employees';
  await expect(EmployeeDetailPage({ params: Promise.resolve({ id: 'employee' }) })).rejects.toThrow('Employee details could not load.');
});
