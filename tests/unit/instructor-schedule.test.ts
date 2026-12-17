import { describe, expect, it } from 'vitest';
import {
  canAccessSchedule,
  formatTimeOfDay,
  getInstructorSchedule,
  getWeeklyChecklist,
  isWeekStart,
  listWeeklyChecklistSummaries,
  mergeChecklistItems,
  pickStudentInstructorView,
  resolveStudentInstructor,
  setChecklistItem,
  summarizeChecklist,
  summarizeHolderWeeks,
  upsertInstructorSchedule,
  validateScheduleInput,
  weekStartFor,
  WEEKLY_CHECKLIST_ITEMS,
} from '@/lib/program-holder/instructor-schedule';

/** Minimal in-memory Supabase-shaped fake: eq/in/is filters + upsert on the conflict key. */
function createFakeDb(seed: Record<string, any[]>) {
  const tables: Record<string, any[]> = JSON.parse(JSON.stringify(seed));
  const upserts: { table: string; row: any; options: any }[] = [];
  function from(table: string) {
    const filters: Array<(row: any) => boolean> = [];
    let pendingUpsert: any = null;
    const matched = () => (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
    const builder: any = {
      select: () => builder,
      eq: (col: string, val: any) => {
        filters.push((row) => row[col] === val);
        return builder;
      },
      in: (col: string, vals: any[]) => {
        filters.push((row) => vals.includes(row[col]));
        return builder;
      },
      or: () => builder, // identity filtering happens in the lib via learnerProfileId
      is: (col: string, val: any) => {
        filters.push((row) => (row[col] ?? null) === val);
        return builder;
      },
      upsert: (row: any, options: any) => {
        pendingUpsert = { row, options };
        upserts.push({ table, row, options });
        const keys = String(options?.onConflict || 'id').split(',');
        const rows = (tables[table] = tables[table] ?? []);
        const idx = rows.findIndex((r) => keys.every((k) => r[k] === row[k]));
        if (idx >= 0) rows[idx] = { ...rows[idx], ...row };
        else rows.push({ id: `row-${upserts.length}`, ...row });
        return builder;
      },
      maybeSingle: async () => ({ data: matched()[0] ?? null, error: null }),
      single: async () => ({ data: matched()[0] ?? pendingUpsert?.row ?? null, error: null }),
      then: (resolve: (value: any) => void) => resolve({ data: matched(), error: null }),
    };
    return builder;
  }
  return { db: { from }, upserts, tables };
}

const VALID_BODY = {
  lectureWeekday: 2,
  lectureTime: '18:00',
  lectureDurationMinutes: 60,
  lectureMode: 'live',
  qaWeekday: 4,
  qaTime: '18:00',
  qaDurationMinutes: 60,
  qaLocation: 'Video meeting',
  checkinWeekday: 1,
  reviewWeekday: 5,
};

describe('validateScheduleInput', () => {
  it('accepts a complete schedule and normalizes it', () => {
    const result = validateScheduleInput(VALID_BODY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.lectureWeekday).toBe(2);
      expect(result.value.lectureTime).toBe('18:00');
      expect(result.value.timezone).toBe('America/Indiana/Indianapolis');
    }
  });

  it('rejects an out-of-range weekday, a non-time, and a too-short session', () => {
    expect(validateScheduleInput({ ...VALID_BODY, lectureWeekday: 7 }).ok).toBe(false);
    expect(validateScheduleInput({ ...VALID_BODY, qaTime: '6pm' }).ok).toBe(false);
    expect(validateScheduleInput({ ...VALID_BODY, qaDurationMinutes: 5 }).ok).toBe(false);
    expect(validateScheduleInput({ ...VALID_BODY, lectureMode: 'smoke-signals' }).ok).toBe(false);
  });
});

describe('week math', () => {
  it('returns the Monday of the week, in UTC', () => {
    expect(weekStartFor('2026-12-14')).toBe('2026-12-14'); // Monday itself
    expect(weekStartFor('2026-12-16')).toBe('2026-12-14'); // Wednesday
    expect(weekStartFor('2026-12-20')).toBe('2026-12-14'); // Sunday
    expect(weekStartFor('2026-12-21')).toBe('2026-12-21'); // next Monday
  });

  it('recognizes only Mondays as week starts', () => {
    expect(isWeekStart('2026-12-14')).toBe(true);
    expect(isWeekStart('2026-12-15')).toBe(false);
    expect(isWeekStart('14-12-2026')).toBe(false);
    expect(isWeekStart('')).toBe(false);
  });

  it('formats stored times for display', () => {
    expect(formatTimeOfDay('18:00:00')).toBe('6:00 PM');
    expect(formatTimeOfDay('09:30')).toBe('9:30 AM');
    expect(formatTimeOfDay('12:00')).toBe('12:00 PM');
    expect(formatTimeOfDay('00:15')).toBe('12:15 AM');
  });
});

describe('checklist generation and completion', () => {
  it('generates the five canonical items for a week with nothing stored', () => {
    const items = mergeChecklistItems([]);
    expect(items).toHaveLength(WEEKLY_CHECKLIST_ITEMS.length);
    expect(items.map((item) => item.key)).toEqual([
      'checkins_sent',
      'lecture_delivered',
      'qa_held',
      'progress_reviewed',
      'messages_responded',
    ]);
    expect(items.every((item) => item.done === false)).toBe(true);
    expect(summarizeChecklist(items)).toEqual({ total: 5, doneCount: 0, complete: false });
  });

  it('merges stored rows over the canonical items and ignores unknown keys', () => {
    const items = mergeChecklistItems([
      { item_key: 'qa_held', done: true, done_at: '2026-12-17T23:00:00Z', note: null },
      { item_key: 'not_a_real_item', done: true },
    ]);
    expect(items.find((item) => item.key === 'qa_held')?.done).toBe(true);
    expect(items).toHaveLength(5);
    expect(summarizeChecklist(items).doneCount).toBe(1);
  });

  it('reports complete only when every item is done', () => {
    const all = mergeChecklistItems(
      WEEKLY_CHECKLIST_ITEMS.map((item) => ({ item_key: item.key, done: true })),
    );
    expect(summarizeChecklist(all).complete).toBe(true);
  });

  it('rolls completion up per holder for the admin view', () => {
    const summaries = summarizeHolderWeeks(
      ['holder-a', 'holder-b'],
      [
        ...WEEKLY_CHECKLIST_ITEMS.map((item) => ({
          program_holder_id: 'holder-a',
          item_key: item.key,
          done: true,
        })),
        { program_holder_id: 'holder-b', item_key: 'lecture_delivered', done: true },
      ],
      '2026-12-14',
    );
    expect(summaries.find((s) => s.holderId === 'holder-a')?.complete).toBe(true);
    const b = summaries.find((s) => s.holderId === 'holder-b');
    expect(b?.complete).toBe(false);
    expect(b?.doneCount).toBe(1);
  });
});

describe('schedule scoping', () => {
  it('lets a holder access only her own schedule; admins may read any', () => {
    expect(canAccessSchedule({ holderId: 'holder-a', isPlatformAdmin: false }, 'holder-a')).toBe(true);
    expect(canAccessSchedule({ holderId: 'holder-a', isPlatformAdmin: false }, 'holder-b')).toBe(false);
    expect(canAccessSchedule({ holderId: null, isPlatformAdmin: true }, 'holder-b')).toBe(true);
    expect(canAccessSchedule({ holderId: null, isPlatformAdmin: false }, 'holder-b')).toBe(false);
  });

  it('keys the schedule upsert by the caller-resolved holder id', async () => {
    const { db, upserts } = createFakeDb({ instructor_weekly_schedules: [] });
    const validation = validateScheduleInput(VALID_BODY);
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    const saved = await upsertInstructorSchedule(db, 'holder-a', 'user-a', validation.value);
    expect(upserts).toHaveLength(1);
    expect(upserts[0].table).toBe('instructor_weekly_schedules');
    expect(upserts[0].row.program_holder_id).toBe('holder-a');
    expect(upserts[0].options).toEqual({ onConflict: 'program_holder_id' });
    expect(saved.program_holder_id).toBe('holder-a');
    const readBack = await getInstructorSchedule(db, 'holder-a');
    expect(readBack?.qa_weekday).toBe(4);
    expect(await getInstructorSchedule(db, 'holder-b')).toBeNull();
  });

  it('keys checklist writes by holder + week + item and rejects unknown items/weeks', async () => {
    const { db, upserts } = createFakeDb({ instructor_weekly_checklist_items: [] });
    const checklist = await setChecklistItem(
      db, 'holder-a', 'user-a', '2026-12-14', 'lecture_delivered', true,
    );
    expect(checklist.items.find((item) => item.key === 'lecture_delivered')?.done).toBe(true);
    expect(upserts[0].row.program_holder_id).toBe('holder-a');
    expect(upserts[0].options).toEqual({
      onConflict: 'program_holder_id,week_start,item_key',
    });
    await expect(
      setChecklistItem(db, 'holder-a', 'user-a', '2026-12-14', 'bogus_item', true),
    ).rejects.toThrow('INSTRUCTOR_CHECKLIST_ITEM_UNKNOWN');
    await expect(
      setChecklistItem(db, 'holder-a', 'user-a', '2026-12-15', 'qa_held', true),
    ).rejects.toThrow('INSTRUCTOR_CHECKLIST_WEEK_INVALID');
    const fresh = await getWeeklyChecklist(db, 'holder-b', '2026-12-14');
    expect(fresh.doneCount).toBe(0);
  });
});

describe('student view resolution', () => {
  const scheduleA: any = {
    id: 'sched-a',
    program_holder_id: 'holder-a',
    lecture_weekday: 2,
    lecture_time: '18:00:00',
    lecture_duration_minutes: 60,
    lecture_mode: 'live',
    qa_weekday: 4,
    qa_time: '18:00:00',
    qa_duration_minutes: 60,
    qa_location: null,
    checkin_weekday: 1,
    review_weekday: 5,
    timezone: 'America/Indiana/Indianapolis',
    notes: null,
  };
  const scheduleB: any = { ...scheduleA, id: 'sched-b', program_holder_id: 'holder-b' };

  it("returns only the schedule of the holder on the student's own enrollment", () => {
    const view = pickStudentInstructorView(
      [{ program_holder_id: 'holder-a', status: 'active', revoked_at: null }],
      [scheduleA, scheduleB],
      [
        { id: 'holder-a', full_name: 'Carlina Wilkes' },
        { id: 'holder-b', full_name: 'Another Holder' },
      ],
    );
    expect(view?.holderId).toBe('holder-a');
    expect(view?.instructorName).toBe('Carlina Wilkes');
    expect(view?.schedule?.id).toBe('sched-a');
  });

  it('returns a null schedule (never another holder’s) when the own holder has not posted one', () => {
    const view = pickStudentInstructorView(
      [{ program_holder_id: 'holder-a', status: 'active', revoked_at: null }],
      [scheduleB],
      [{ id: 'holder-a', full_name: 'Carlina Wilkes' }],
    );
    expect(view?.holderId).toBe('holder-a');
    expect(view?.schedule).toBeNull();
  });

  it('ignores withdrawn and revoked enrollments', () => {
    expect(
      pickStudentInstructorView(
        [{ program_holder_id: 'holder-a', status: 'withdrawn', revoked_at: null }],
        [scheduleA],
        [],
      ),
    ).toBeNull();
    expect(
      pickStudentInstructorView(
        [{ program_holder_id: 'holder-a', status: 'active', revoked_at: '2026-12-01T00:00:00Z' }],
        [scheduleA],
        [],
      ),
    ).toBeNull();
  });

  it('resolves end to end through the student’s own enrollments only', async () => {
    const { db } = createFakeDb({
      program_enrollments: [
        {
          id: 'enr-1', user_id: 'student-1', student_id: 'student-1',
          program_id: 'prog-bk', program_holder_id: 'holder-a',
          status: 'active', revoked_at: null,
        },
        {
          id: 'enr-2', user_id: 'student-2', student_id: 'student-2',
          program_id: 'prog-bk', program_holder_id: 'holder-b',
          status: 'active', revoked_at: null,
        },
      ],
      instructor_weekly_schedules: [scheduleA, scheduleB],
      program_holders: [
        { id: 'holder-a', contact_name: 'Dr. Carlina A. Wilkes', name: 'Center of Destiny' },
        { id: 'holder-b', contact_name: 'Another Holder', name: 'Other Org' },
      ],
      profiles: [
        // Student profiles carry their assigned holder id too and must
        // never be named as the instructor, even when they sort first.
        { program_holder_id: 'holder-a', full_name: 'Fellow Student', role: 'student' },
        { program_holder_id: 'holder-a', full_name: 'Carlina Wilkes', role: 'program_holder' },
        { program_holder_id: 'holder-b', full_name: 'Another Holder', role: 'program_holder' },
      ],
    });
    const view = await resolveStudentInstructor(db, 'student-1');
    expect(view?.instructorName).toBe('Dr. Carlina A. Wilkes');
    expect(view?.schedule?.program_holder_id).toBe('holder-a');
    expect(await resolveStudentInstructor(db, 'student-unknown')).toBeNull();
  });
});

describe('admin summaries through the db wrapper', () => {
  it('lists one summary per holder who has a schedule', async () => {
    const { db } = createFakeDb({
      instructor_weekly_schedules: [
        { program_holder_id: 'holder-a' },
        { program_holder_id: 'holder-b' },
      ],
      instructor_weekly_checklist_items: WEEKLY_CHECKLIST_ITEMS.map((item) => ({
        program_holder_id: 'holder-a',
        week_start: '2026-12-14',
        item_key: item.key,
        done: true,
        done_at: '2026-12-15T00:00:00Z',
        note: null,
      })),
    });
    const summaries = await listWeeklyChecklistSummaries(db, '2026-12-14');
    expect(summaries).toHaveLength(2);
    expect(summaries.find((s) => s.holderId === 'holder-a')?.complete).toBe(true);
    expect(summaries.find((s) => s.holderId === 'holder-b')?.doneCount).toBe(0);
  });
});
