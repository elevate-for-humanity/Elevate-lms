import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { summarizeRecordedLeave, summarizeEmployeeTime, hrWeekStart } from '@/lib/hr/recorded-metrics';

const state = vi.hoisted(() => ({ failed: '', denied: false, tables: {} as Record<string, unknown[]>, calls: [] as string[] }));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: async () => {
  if (state.denied) throw new Error('FORBIDDEN');
  return { user: { id: 'admin' }, profile: { role: 'admin' }, effectiveRoles: ['admin'] };
} }));
vi.mock('@/lib/admin/authorized-data-client', () => ({ getAuthorizedAdminDataClient: async () => ({ from(table: string) {
  state.calls.push(table);
  const result = () => ({ data: state.tables[table] ?? [], count: (state.tables[table] ?? []).length, error: state.failed === table ? { message: 'permission denied' } : null });
  const q: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'gte', 'lte', 'order', 'limit']) q[method] = () => q;
  q.range = async () => result();
  q.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve);
  return q;
} }) }));
import JRIParticipantsPage from '@/apps/admin/app/jri/participants/page';
import TimePage from '@/apps/admin/app/hr/time/page';
import LeavePage from '@/apps/admin/app/hr/leave/page';
import ReviewQueuePage from '@/apps/admin/app/review-queue/page';

beforeEach(() => { state.failed = ''; state.denied = false; state.tables = {}; state.calls = []; });
afterEach(cleanup);

it('retains authorization before using privileged records', async () => {
  state.denied = true;
  await expect(JRIParticipantsPage()).rejects.toThrow('FORBIDDEN');
  expect(state.calls).toEqual([]);
});

it('renders JRI participant identity and actual enrollment fields without nonexistent joins', async () => {
  state.tables.jri_participants = [{ id: 'participant', user_id: 'student', program: 'Recorded JRI program', status: 'active', enrolled_at: '2026-11-20', employment_status: 'employed' }];
  state.tables.profiles = [{ id: 'student', full_name: 'Recorded Learner', email: 'learner@example.invalid' }];
  render(await JRIParticipantsPage());
  expect(screen.getByText('Recorded Learner')).toBeInTheDocument();
  expect(screen.getByText('Recorded JRI program')).toBeInTheDocument();
  expect(screen.getByText('employed')).toBeInTheDocument();
});

it('does not convert a denied JRI or HR time source into empty success', async () => {
  state.failed = 'jri_participants';
  await expect(JRIParticipantsPage()).rejects.toThrow('JRI participant records could not load');
  state.failed = 'time_entries';
  await expect(TimePage()).rejects.toEqual({ message: 'permission denied' });
});

it('renders zero recorded time when database is empty instead of seeded operational numbers', async () => {
  render(await TimePage());
  expect(screen.getByText('0h')).toBeInTheDocument();
  expect(screen.getByText('No recorded employee time entries for this week.')).toBeInTheDocument();
  expect(screen.queryByText('156h')).not.toBeInTheDocument();
});

it('keeps queue count-source failures visible instead of displaying All(0)', async () => {
  state.failed = 'review_queue';
  await expect(ReviewQueuePage({ searchParams: Promise.resolve({}) })).rejects.toThrow('Review queue source records could not load');
});

it('resolves leave employee identity through employees rather than profiles keyed by employee id', async () => {
  state.tables.leave_requests = [{ id: 'request', employee_id: 'employee', status: 'pending', start_date: '2026-12-01', end_date: '2026-12-02', reviewed_at: null }];
  state.tables.employees = [{ id: 'employee', first_name: 'Recorded', last_name: 'Employee' }];
  render(await LeavePage());
  expect(screen.getByText('Recorded Employee')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled(); // leave-decide shell action is connected
  expect(state.calls).not.toContain('profiles');
});

it('counts approved leave from review dates and distinct employees actually on leave', () => {
  const rows = [
    { id: '1', employee_id: 'a', status: 'approved', start_date: '2026-12-01', end_date: '2026-12-02', reviewed_at: '2026-12-01T15:00:00Z' },
    { id: '2', employee_id: 'a', status: 'approved', start_date: '2026-12-01', end_date: '2026-12-01', reviewed_at: '2026-11-30T15:00:00Z' },
    { id: '3', employee_id: 'b', status: 'pending', start_date: '2026-12-01', end_date: '2026-12-02', reviewed_at: null },
  ];
  expect(summarizeRecordedLeave(rows, '2026-12-01')).toEqual({ pending: [rows[2]], approvedThisMonth: 1, onLeaveToday: 1 });
});

it('summarizes only recorded valid hours and distinct open-entry employees', () => {
  const base = { employee_id: 'a', entry_date: '2026-12-01', clock_in: '09:00', clock_out: null, status: 'pending' };
  expect(summarizeEmployeeTime([{ ...base, id: '1', total_hours: 2.5 }, { ...base, id: '2', total_hours: '3.25' }, { ...base, id: '3', total_hours: null }, { ...base, id: '4', total_hours: '-2' }])).toEqual({ hours: 5.75, clockedIn: 1, entries: 4 });
  expect(hrWeekStart('2026-12-01')).toBe('2026-11-30');
  expect(hrWeekStart('2026-12-06')).toBe('2026-11-30');
});
