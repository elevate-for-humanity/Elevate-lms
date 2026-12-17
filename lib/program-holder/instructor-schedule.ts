import { learnerProfileId } from './enrollment-identity';

/**
 * Instructor weekly schedule + weekly teaching checklist.
 *
 * One recurring weekly rhythm per program holder (lecture, live Q&A,
 * personal check-in day, progress-review day) and the five required
 * weekly teaching actions, stored per holder per week. The holder edits
 * only her own schedule; a student resolves only the schedule of the
 * holder on their own enrollments; platform admins read any holder for
 * oversight. All scoping decisions live in the pure helpers below so
 * they are testable without a database; the db functions are thin
 * wrappers that always key writes by the caller's resolved holder id,
 * never by a client-supplied one.
 */

export const WEEKDAY_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export interface InstructorSchedule {
  id: string;
  program_holder_id: string;
  lecture_weekday: number;
  lecture_time: string;
  lecture_duration_minutes: number;
  lecture_mode: 'live' | 'recorded';
  qa_weekday: number;
  qa_time: string;
  qa_duration_minutes: number;
  qa_location: string | null;
  checkin_weekday: number;
  review_weekday: number;
  timezone: string;
  notes: string | null;
  updated_at?: string | null;
}

export interface InstructorScheduleInput {
  lectureWeekday: number;
  lectureTime: string;
  lectureDurationMinutes: number;
  lectureMode: 'live' | 'recorded';
  qaWeekday: number;
  qaTime: string;
  qaDurationMinutes: number;
  qaLocation: string | null;
  checkinWeekday: number;
  reviewWeekday: number;
  timezone: string;
  notes: string | null;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function weekdayValue(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 6 ? n : null;
}

function durationValue(value: unknown, fallback: number): number | null {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= 15 && n <= 240 ? n : null;
}

function timeValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, 5);
  return TIME_PATTERN.test(trimmed) ? trimmed : null;
}

export type ScheduleValidation =
  | { ok: true; value: InstructorScheduleInput }
  | { ok: false; error: string };

export function validateScheduleInput(body: any): ScheduleValidation {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Schedule details are required.' };
  }
  const lectureWeekday = weekdayValue(body.lectureWeekday);
  const qaWeekday = weekdayValue(body.qaWeekday);
  const checkinWeekday = weekdayValue(body.checkinWeekday);
  const reviewWeekday = weekdayValue(body.reviewWeekday);
  if (lectureWeekday === null || qaWeekday === null || checkinWeekday === null || reviewWeekday === null) {
    return {
      ok: false,
      error: 'Choose a day of the week for the lecture, Q&A, check-ins, and progress review.',
    };
  }
  const lectureTime = timeValue(body.lectureTime);
  const qaTime = timeValue(body.qaTime);
  if (!lectureTime || !qaTime) {
    return { ok: false, error: 'Lecture and Q&A times must be valid times (HH:MM, 24-hour).' };
  }
  const lectureDurationMinutes = durationValue(body.lectureDurationMinutes, 60);
  const qaDurationMinutes = durationValue(body.qaDurationMinutes, 60);
  if (lectureDurationMinutes === null || qaDurationMinutes === null) {
    return { ok: false, error: 'Session lengths must be between 15 and 240 minutes.' };
  }
  const lectureMode =
    body.lectureMode === undefined || body.lectureMode === 'live'
      ? 'live'
      : body.lectureMode === 'recorded'
        ? 'recorded'
        : null;
  if (lectureMode === null) {
    return { ok: false, error: 'Lecture mode must be live or recorded.' };
  }
  const qaLocation =
    typeof body.qaLocation === 'string' ? body.qaLocation.trim().slice(0, 300) || null : null;
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 1000) || null : null;
  const timezone =
    typeof body.timezone === 'string' && body.timezone.trim()
      ? body.timezone.trim().slice(0, 80)
      : 'America/Indiana/Indianapolis';
  return {
    ok: true,
    value: {
      lectureWeekday,
      lectureTime,
      lectureDurationMinutes,
      lectureMode,
      qaWeekday,
      qaTime,
      qaDurationMinutes,
      qaLocation,
      checkinWeekday,
      reviewWeekday,
      timezone,
      notes,
    },
  };
}

export function scheduleRowFromInput(
  holderId: string,
  userId: string,
  value: InstructorScheduleInput,
) {
  return {
    program_holder_id: holderId,
    lecture_weekday: value.lectureWeekday,
    lecture_time: value.lectureTime,
    lecture_duration_minutes: value.lectureDurationMinutes,
    lecture_mode: value.lectureMode,
    qa_weekday: value.qaWeekday,
    qa_time: value.qaTime,
    qa_duration_minutes: value.qaDurationMinutes,
    qa_location: value.qaLocation,
    checkin_weekday: value.checkinWeekday,
    review_weekday: value.reviewWeekday,
    timezone: value.timezone,
    notes: value.notes,
    updated_by: userId,
    updated_at: new Date().toISOString(),
  };
}

/** A holder may touch only her own schedule; platform admins may read any. */
export function canAccessSchedule(
  actor: { holderId: string | null; isPlatformAdmin: boolean },
  scheduleHolderId: string,
): boolean {
  return actor.isPlatformAdmin || (actor.holderId !== null && actor.holderId === scheduleHolderId);
}

// ---------------------------------------------------------------------------
// Weekly checklist
// ---------------------------------------------------------------------------

export interface WeeklyChecklistItemDef {
  key: string;
  label: string;
  detail: string;
}

/** The five required weekly teaching actions, in checklist order. */
export const WEEKLY_CHECKLIST_ITEMS: WeeklyChecklistItemDef[] = [
  {
    key: 'checkins_sent',
    label: 'Personal check-in email sent to every student',
    detail:
      'One personal email per student this week: where they are, what is next, one human line.',
  },
  {
    key: 'lecture_delivered',
    label: 'Weekly lecture taught or posted',
    detail: "One lecture on this week's lessons, posted where students can find it.",
  },
  {
    key: 'qa_held',
    label: 'Live Q&A / office hour held',
    detail: 'Held at the posted day and time, in person or by video.',
  },
  {
    key: 'progress_reviewed',
    label: "Every student's progress reviewed",
    detail:
      'Lesson and workbook progress checked for every student; stuck students noted and contacted.',
  },
  {
    key: 'messages_responded',
    label: 'Student messages answered within one business day',
    detail: 'Every student message received this week has a reply.',
  },
];

export const WEEKLY_CHECKLIST_KEYS: string[] = WEEKLY_CHECKLIST_ITEMS.map((item) => item.key);

export interface ChecklistItemState extends WeeklyChecklistItemDef {
  done: boolean;
  doneAt: string | null;
  note: string | null;
}

/** Monday (YYYY-MM-DD, UTC) of the week containing the given date. */
export function weekStartFor(input: Date | string): string {
  const date =
    typeof input === 'string' ? new Date(`${input.slice(0, 10)}T00:00:00Z`) : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  const diff = (date.getUTCDay() + 6) % 7; // days since Monday
  date.setUTCDate(date.getUTCDate() - diff);
  return date.toISOString().slice(0, 10);
}

export function isWeekStart(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    weekStartFor(value) === value
  );
}

/** Canonical checklist for a week: stored rows merged over the five items. */
export function mergeChecklistItems(storedRows: any[] | null | undefined): ChecklistItemState[] {
  const byKey = new Map<string, any>();
  for (const row of storedRows ?? []) {
    if (row && typeof row.item_key === 'string') byKey.set(row.item_key, row);
  }
  return WEEKLY_CHECKLIST_ITEMS.map((def) => {
    const row = byKey.get(def.key);
    return {
      ...def,
      done: row?.done === true,
      doneAt: row?.done_at ?? null,
      note: row?.note ?? null,
    };
  });
}

export function summarizeChecklist(items: ChecklistItemState[]) {
  const doneCount = items.filter((item) => item.done).length;
  return {
    total: items.length,
    doneCount,
    complete: items.length > 0 && doneCount === items.length,
  };
}

/** Per-holder completion rollup for one week (admin oversight view). */
export function summarizeHolderWeeks(holderIds: string[], storedRows: any[], weekStart: string) {
  return holderIds.map((holderId) => {
    const items = mergeChecklistItems(
      (storedRows ?? []).filter((row) => String(row?.program_holder_id) === holderId),
    );
    return { holderId, weekStart, items, ...summarizeChecklist(items) };
  });
}

// ---------------------------------------------------------------------------
// Display helpers (student view)
// ---------------------------------------------------------------------------

export function formatTimeOfDay(time: string): string {
  const [hourRaw, minuteRaw] = String(time).split(':');
  const hour = Number(hourRaw);
  const minute = String(minuteRaw ?? '00').padStart(2, '0');
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return String(time);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  return `${hour % 12 || 12}:${minute} ${suffix}`;
}

export function describeSchedule(schedule: InstructorSchedule) {
  return [
    {
      label: 'Weekly lecture',
      value: `${WEEKDAY_LABELS[schedule.lecture_weekday]}s at ${formatTimeOfDay(schedule.lecture_time)} (${
        schedule.lecture_mode === 'recorded' ? 'recorded and posted for you' : 'live'
      }, ${schedule.lecture_duration_minutes} min)`,
    },
    {
      label: 'Live Q&A / office hour',
      value: `${WEEKDAY_LABELS[schedule.qa_weekday]}s at ${formatTimeOfDay(schedule.qa_time)} (${
        schedule.qa_duration_minutes
      } min)${schedule.qa_location ? ` — ${schedule.qa_location}` : ''}`,
    },
    {
      label: 'Personal check-in email from your instructor',
      value: `Every ${WEEKDAY_LABELS[schedule.checkin_weekday]}`,
    },
  ];
}

// ---------------------------------------------------------------------------
// Student resolution: a student sees only their own instructor's schedule.
// ---------------------------------------------------------------------------

export interface StudentInstructorView {
  holderId: string;
  instructorName: string;
  schedule: InstructorSchedule | null;
}

const STUDENT_ENROLLMENT_STATUSES = [
  'active',
  'enrolled',
  'in_progress',
  'confirmed',
  'funded',
  'completed',
  'graduated',
  'suspended',
  'payment_required',
];

export function pickStudentInstructorView(
  enrollments: any[],
  schedules: InstructorSchedule[],
  holderNames: { id: string; full_name?: string | null }[],
): StudentInstructorView | null {
  for (const row of enrollments ?? []) {
    if (!row?.program_holder_id || row.revoked_at) continue;
    if (!STUDENT_ENROLLMENT_STATUSES.includes(String(row.status))) continue;
    const holderId = String(row.program_holder_id);
    return {
      holderId,
      instructorName:
        holderNames.find((holder) => holder.id === holderId)?.full_name || 'Your instructor',
      schedule: schedules.find((item) => item.program_holder_id === holderId) ?? null,
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Database wrappers (db is the service-role client; routes authorize first)
// ---------------------------------------------------------------------------

export async function getInstructorSchedule(
  db: any,
  holderId: string,
): Promise<InstructorSchedule | null> {
  const { data, error } = await db
    .from('instructor_weekly_schedules')
    .select('*')
    .eq('program_holder_id', holderId)
    .maybeSingle();
  if (error) throw new Error('INSTRUCTOR_SCHEDULE_UNAVAILABLE');
  return (data as InstructorSchedule) ?? null;
}

export async function upsertInstructorSchedule(
  db: any,
  holderId: string,
  userId: string,
  value: InstructorScheduleInput,
): Promise<InstructorSchedule> {
  const row = scheduleRowFromInput(holderId, userId, value);
  const { data, error } = await db
    .from('instructor_weekly_schedules')
    .upsert(row, { onConflict: 'program_holder_id' })
    .select('*')
    .single();
  if (error) throw new Error('INSTRUCTOR_SCHEDULE_SAVE_FAILED');
  return data as InstructorSchedule;
}

export async function getWeeklyChecklist(db: any, holderId: string, weekStart: string) {
  const { data, error } = await db
    .from('instructor_weekly_checklist_items')
    .select('*')
    .eq('program_holder_id', holderId)
    .eq('week_start', weekStart);
  if (error) throw new Error('INSTRUCTOR_CHECKLIST_UNAVAILABLE');
  const items = mergeChecklistItems(data ?? []);
  return { weekStart, items, ...summarizeChecklist(items) };
}

export async function setChecklistItem(
  db: any,
  holderId: string,
  userId: string,
  weekStart: string,
  itemKey: string,
  done: boolean,
  note?: string | null,
) {
  if (!WEEKLY_CHECKLIST_KEYS.includes(itemKey)) {
    throw new Error('INSTRUCTOR_CHECKLIST_ITEM_UNKNOWN');
  }
  if (!isWeekStart(weekStart)) {
    throw new Error('INSTRUCTOR_CHECKLIST_WEEK_INVALID');
  }
  const row = {
    program_holder_id: holderId,
    week_start: weekStart,
    item_key: itemKey,
    done,
    done_at: done ? new Date().toISOString() : null,
    note: typeof note === 'string' ? note.trim().slice(0, 500) || null : null,
    updated_by: userId,
    updated_at: new Date().toISOString(),
  };
  const { error } = await db
    .from('instructor_weekly_checklist_items')
    .upsert(row, { onConflict: 'program_holder_id,week_start,item_key' });
  if (error) throw new Error('INSTRUCTOR_CHECKLIST_SAVE_FAILED');
  return getWeeklyChecklist(db, holderId, weekStart);
}

export async function resolveStudentInstructor(
  db: any,
  studentUserId: string,
): Promise<StudentInstructorView | null> {
  const { data: enrollments, error } = await db
    .from('program_enrollments')
    .select('id,user_id,student_id,program_id,program_holder_id,status,revoked_at')
    .or(`user_id.eq.${studentUserId},student_id.eq.${studentUserId}`)
    .is('revoked_at', null);
  if (error) throw new Error('STUDENT_ENROLLMENTS_UNAVAILABLE');
  const mine = (enrollments ?? []).filter(
    (row: any) => learnerProfileId(row) === studentUserId && row.program_holder_id,
  );
  if (!mine.length) return null;
  const holderIds = [...new Set<string>(mine.map((row: any) => String(row.program_holder_id)))];
  const [schedulesResult, holdersResult, profilesResult] = await Promise.all([
    db.from('instructor_weekly_schedules').select('*').in('program_holder_id', holderIds),
    db.from('program_holders').select('id,contact_name,name').in('id', holderIds),
    db
      .from('profiles')
      .select('program_holder_id,full_name,role')
      .in('program_holder_id', holderIds)
      .eq('role', 'program_holder'),
  ]);
  // Fail safe for the student: a schedule-store failure (for example the
  // weekly-schedule migration not yet applied in an environment) must not
  // hide an instructor who is assigned on the enrollment. The view renders
  // the instructor with no posted class times instead of "no instructor".
  const schedules = schedulesResult.error ? [] : ((schedulesResult.data ?? []) as InstructorSchedule[]);
  // Instructor name comes from the holder record's contact, then the
  // program-holder profile. Student profiles also carry program_holder_id
  // (their assigned holder), so an unfiltered profiles lookup can name a
  // fellow student as the instructor.
  const holderNames = holderIds.map((holderId) => {
    const holder = (holdersResult.data ?? []).find((row: any) => String(row.id) === holderId);
    const profile = (profilesResult.data ?? []).find(
      (row: any) => String(row.program_holder_id) === holderId,
    );
    return {
      id: holderId,
      full_name: holder?.contact_name || profile?.full_name || holder?.name || null,
    };
  });
  return pickStudentInstructorView(mine, schedules, holderNames);
}

/** Admin oversight: completion state for every holder who has a schedule. */
export async function listWeeklyChecklistSummaries(db: any, weekStart: string) {
  const [schedulesResult, rowsResult] = await Promise.all([
    db.from('instructor_weekly_schedules').select('program_holder_id'),
    db
      .from('instructor_weekly_checklist_items')
      .select('program_holder_id,item_key,done,done_at,note')
      .eq('week_start', weekStart),
  ]);
  if (schedulesResult.error || rowsResult.error) {
    throw new Error('INSTRUCTOR_CHECKLIST_SUMMARY_UNAVAILABLE');
  }
  const holderIdSet = new Set<string>();
  for (const row of schedulesResult.data ?? []) {
    holderIdSet.add(String((row as any).program_holder_id));
  }
  const holderIds = [...holderIdSet];
  return summarizeHolderWeeks(holderIds, rowsResult.data ?? [], weekStart);
}
