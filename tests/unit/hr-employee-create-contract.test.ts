import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ denied: false, failed: false, payload: null as Record<string, unknown> | null, redirect: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: state.redirect }));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: async () => { if (state.denied) throw new Error('FORBIDDEN'); return { user: { id: 'admin' }, effectiveRoles: ['admin'] }; } }));
vi.mock('@/lib/admin/authorized-data-client', () => ({ getAuthorizedAdminDataClient: async () => ({ from: (table: string) => {
  if (table !== 'employees') throw new Error('Unexpected table');
  return { insert: async (payload: Record<string, unknown>) => { state.payload = payload; return { error: state.failed ? { message: 'Insert denied' } : null }; } };
} }) }));
import { createEmployeeAction } from '@/apps/admin/app/hr/employees/new/actions';
beforeEach(() => { state.denied = false; state.failed = false; state.payload = null; state.redirect.mockClear(); });
function form() { const f = new FormData(); for (const [key, value] of Object.entries({ first_name: 'Recorded', last_name: 'Employee', email: 'employee@example.invalid', job_title: 'Instructor', hire_date: '2026-12-01' })) f.set(key, value); return f; }
it('writes actual schema columns and redirects only after a successful save', async () => {
  await createEmployeeAction(form());
  expect(state.payload).toMatchObject({ first_name: 'Recorded', last_name: 'Employee', job_title: 'Instructor', department_id: null, status: 'active', employment_status: 'active' });
  expect(state.payload).not.toHaveProperty('department');
  expect(state.payload).not.toHaveProperty('role');
  expect(state.redirect).toHaveBeenCalledWith('/hr/employees');
});
it('does not report success or redirect when persistence fails', async () => {
  state.failed = true;
  await expect(createEmployeeAction(form())).rejects.toThrow('Employee record could not be saved.');
  expect(state.redirect).not.toHaveBeenCalled();
});
it('requires authorization before touching records', async () => {
  state.denied = true;
  await expect(createEmployeeAction(form())).rejects.toThrow('FORBIDDEN');
  expect(state.payload).toBeNull();
});
