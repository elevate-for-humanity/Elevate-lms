import { getTimeclockWorkDate } from '@/lib/timeclock/work-date';

export type LeaveRecord = {
  id: string;
  employee_id: string;
  status: string | null;
  start_date: string | null;
  end_date: string | null;
  reviewed_at: string | null;
};

export function summarizeRecordedLeave(rows: LeaveRecord[], today = getTimeclockWorkDate()) {
  const onLeave = new Set<string>();
  let approvedThisMonth = 0;
  for (const row of rows) {
    if (row.status !== 'approved') continue;
    if (row.reviewed_at && getTimeclockWorkDate(new Date(row.reviewed_at)).slice(0, 7) === today.slice(0, 7)) approvedThisMonth++;
    if (row.start_date && row.end_date && row.start_date <= today && row.end_date >= today) onLeave.add(row.employee_id);
  }
  return { pending: rows.filter(row => row.status === 'pending'), approvedThisMonth, onLeaveToday: onLeave.size };
}

export type EmployeeTimeEntry = {
  id: string;
  employee_id: string;
  entry_date: string;
  clock_in: string | null;
  clock_out: string | null;
  total_hours: number | string | null;
  status: string | null;
};

export function hrWeekStart(today = getTimeclockWorkDate()): string {
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

export function summarizeEmployeeTime(rows: EmployeeTimeEntry[]) {
  let hours = 0;
  const clockedIn = new Set<string>();
  for (const row of rows) {
    if (row.clock_in && !row.clock_out) clockedIn.add(row.employee_id);
    if (row.total_hours !== null && Number.isFinite(Number(row.total_hours)) && Number(row.total_hours) >= 0) hours += Number(row.total_hours);
  }
  return { hours, clockedIn: clockedIn.size, entries: rows.length };
}
