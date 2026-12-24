import 'server-only';
import { logger } from '@/lib/logger';
import { TESTING_TIME_ZONE } from '@/lib/testing/booking-calendar';

/**
 * Testing Center appointment supply.
 *
 * The public booking flow reads published sessions from `testing_slots`.
 * Historically those rows were seeded by one-off migrations (last batch
 * ended Nov 7, 2026), so the calendar silently emptied and no one could
 * book. This generator is the missing machinery: a daily cron keeps a
 * rolling window of shared sessions published, following the established
 * pattern exactly — shared `all` sessions (one room, one capacity pool for
 * every provider), Tuesday–Saturday, 10:30 a.m.–1:00 p.m. Eastern,
 * capacity 6, at the Testing Center in Indianapolis.
 */

export const TESTING_SESSION_EXAM_TYPE = 'all';
export const TESTING_SESSION_START_TIME = '10:30';
export const TESTING_SESSION_END_TIME = '13:00';
export const TESTING_SESSION_CAPACITY = 6;
export const TESTING_SESSION_LOCATION = 'Elevate Testing Center — Indianapolis, IN';
/** ISO day-of-week (Mon=1 … Sun=7): sessions run Tuesday–Saturday. */
export const TESTING_SESSION_ISO_DAYS = [2, 3, 4, 5, 6];
export const TESTING_SLOT_HORIZON_DAYS = 28;

/**
 * Dates (YYYY-MM-DD, Eastern) the Testing Center does not hold sessions.
 * The Testing Center extends this list; the generator skips these dates.
 */
export const TESTING_CENTER_CLOSED_DATES: string[] = ['2026-12-25', '2027-01-01'];

export interface TestingSessionSpec {
  /** ISO date in the Testing Center time zone, YYYY-MM-DD. */
  date: string;
  startTime: string;
  endTime: string;
}

function zoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  const wallAsUtc = Date.UTC(
    values.year,
    values.month - 1,
    values.day,
    values.hour % 24,
    values.minute,
    values.second,
  );
  return wallAsUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Convert an Eastern wall-clock time on a YYYY-MM-DD date to a UTC ISO instant. */
export function easternWallTimeToUtcIso(date: string, time: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  let guess = Date.UTC(year, month - 1, day, hour, minute);
  // Two passes settle the offset across DST transitions.
  for (let pass = 0; pass < 2; pass++) {
    const corrected = Date.UTC(year, month - 1, day, hour, minute) - zoneOffsetMs(new Date(guess), TESTING_TIME_ZONE);
    if (corrected === guess) break;
    guess = corrected;
  }
  return new Date(guess).toISOString();
}

/** The calendar date (YYYY-MM-DD) in the Testing Center time zone for an instant. */
export function easternDateOf(instant: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TESTING_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const values: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

function isoDayOfWeek(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  const sundayZero = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return sundayZero === 0 ? 7 : sundayZero;
}

/**
 * Plan the sessions that should exist in the window starting tomorrow
 * (Eastern) — the 24-hour booking notice makes same-day sessions
 * unbookable, so the window opens tomorrow. Pure: existing session start
 * instants are passed in and never re-planned.
 */
export function planTestingSessions(params: {
  now: Date;
  horizonDays?: number;
  closedDates?: string[];
  existingStarts?: Iterable<string>;
}): TestingSessionSpec[] {
  const horizonDays = params.horizonDays ?? TESTING_SLOT_HORIZON_DAYS;
  const closed = new Set(params.closedDates ?? TESTING_CENTER_CLOSED_DATES);
  const existing = new Set(params.existingStarts ?? []);
  const firstDate = addDays(easternDateOf(params.now), 1);
  const sessions: TestingSessionSpec[] = [];
  for (let offset = 0; offset < horizonDays; offset++) {
    const date = addDays(firstDate, offset);
    if (!TESTING_SESSION_ISO_DAYS.includes(isoDayOfWeek(date))) continue;
    if (closed.has(date)) continue;
    const startTime = easternWallTimeToUtcIso(date, TESTING_SESSION_START_TIME);
    if (existing.has(startTime)) continue;
    sessions.push({
      date,
      startTime,
      endTime: easternWallTimeToUtcIso(date, TESTING_SESSION_END_TIME),
    });
  }
  return sessions;
}

/**
 * Ensure the rolling window of shared testing sessions exists in
 * `testing_slots`. Idempotent: sessions already published at a planned
 * start instant are left untouched (including their booked counts).
 */
export async function ensureTestingSlots(
  db: any,
  params: { now?: Date; horizonDays?: number; closedDates?: string[] } = {},
): Promise<{ created: number; alreadyPublished: number; horizonDays: number }> {
  const now = params.now ?? new Date();
  const horizonDays = params.horizonDays ?? TESTING_SLOT_HORIZON_DAYS;
  const windowEnd = new Date(now.getTime() + (horizonDays + 1) * 24 * 60 * 60 * 1000).toISOString();
  const { data: existingRows, error: readError } = await db
    .from('testing_slots')
    .select('start_time')
    .eq('exam_type', TESTING_SESSION_EXAM_TYPE)
    .gte('start_time', now.toISOString())
    .lte('start_time', windowEnd);
  if (readError) throw new Error(readError.message);
  const existingStarts = (existingRows ?? []).map(
    (row: { start_time: string }) => new Date(row.start_time).toISOString(),
  );
  const planned = planTestingSessions({
    now,
    horizonDays,
    closedDates: params.closedDates,
    existingStarts,
  });
  if (!planned.length) {
    return { created: 0, alreadyPublished: existingStarts.length, horizonDays };
  }
  const rows = planned.map((session) => ({
    exam_type: TESTING_SESSION_EXAM_TYPE,
    start_time: session.startTime,
    end_time: session.endTime,
    capacity: TESTING_SESSION_CAPACITY,
    location: TESTING_SESSION_LOCATION,
    notes: null,
    is_cancelled: false,
  }));
  const { error: insertError } = await db.from('testing_slots').insert(rows);
  if (insertError) throw new Error(insertError.message);
  logger.info('[testing-slots] published testing sessions', {
    created: rows.length,
    first: rows[0].start_time,
    last: rows[rows.length - 1].start_time,
  });
  return { created: rows.length, alreadyPublished: existingStarts.length, horizonDays };
}
