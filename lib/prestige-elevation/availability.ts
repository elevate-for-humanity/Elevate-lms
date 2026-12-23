/**
 * Prestige Elevation Hub — pure booking logic.
 *
 * No I/O in this module: pricing, overlap, hold and slot rules are pure
 * functions of configuration rows and existing bookings, so they can be
 * unit-tested and shared by the public pages and the API routes.
 *
 * Times are stored as UTC instants; availability windows are wall-clock
 * times in the hub's timezone (America/New_York).
 */

export const HUB_TIME_ZONE = 'America/New_York';

/** A pending payment holds its slot for this long, then releases it. */
export const PENDING_HOLD_MINUTES = 20;

/** Service start times are offered on this grid inside a window. */
export const SLOT_GRID_MINUTES = 30;

export type BookingStatus = 'pending_payment' | 'confirmed' | 'cancelled' | 'payment_failed';

export interface BlockingInterval {
  startAt: string;
  endAt: string;
  status: BookingStatus;
  createdAt: string;
}

export interface AvailabilityWindow {
  /** 0 = Sunday … 6 = Saturday, matching the calendar date's weekday. */
  weekday: number;
  /** Minutes from midnight, hub-local wall clock. */
  startMinutes: number;
  /** Minutes from midnight, hub-local wall clock. */
  endMinutes: number;
}

export function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/** True when an existing booking blocks a new one for the same resource. */
export function isBlockingBooking(booking: BlockingInterval, now: Date): boolean {
  if (booking.status === 'confirmed') return true;
  if (booking.status === 'pending_payment') {
    const created = new Date(booking.createdAt).getTime();
    return Number.isFinite(created) && now.getTime() - created < PENDING_HOLD_MINUTES * 60_000;
  }
  return false;
}

export function hasConflict(
  startAt: string,
  endAt: string,
  existing: BlockingInterval[],
  now: Date,
): boolean {
  const start = new Date(startAt).getTime();
  const end = new Date(endAt).getTime();
  return existing.some(
    (booking) =>
      isBlockingBooking(booking, now) &&
      intervalsOverlap(start, end, new Date(booking.startAt).getTime(), new Date(booking.endAt).getTime()),
  );
}

/**
 * Room quote in cents. Returns null when the room has no usable rate
 * configured — an unpriced room is not bookable, never guessed.
 * Billable time rounds up to whole hours; when both rates exist the
 * cheaper of the pure hourly total and the whole-day total wins.
 */
export function quoteRoomCents(input: {
  hourlyRateCents: number | null;
  dailyRateCents: number | null;
  startAt: string;
  endAt: string;
}): number | null {
  const start = new Date(input.startAt).getTime();
  const end = new Date(input.endAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const billableHours = Math.ceil((end - start) / 3_600_000);
  const hourly =
    input.hourlyRateCents != null && input.hourlyRateCents > 0
      ? billableHours * input.hourlyRateCents
      : null;
  const daily =
    input.dailyRateCents != null && input.dailyRateCents > 0
      ? Math.ceil(billableHours / 24) * input.dailyRateCents
      : null;
  if (hourly != null && daily != null) return Math.min(hourly, daily);
  return hourly ?? daily;
}

// ── Hub-local (America/New_York) wall-clock helpers ─────────────────────────

const etParts = new Intl.DateTimeFormat('en-US', {
  timeZone: HUB_TIME_ZONE,
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Offset of hub-local wall clock ahead of UTC, in ms, at a UTC instant. */
function etOffsetMs(utcMs: number): number {
  const parts = etParts.formatToParts(new Date(utcMs));
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const wallAsUtc = Date.UTC(
    value('year'),
    value('month') - 1,
    value('day'),
    value('hour') % 24,
    value('minute'),
    value('second'),
  );
  return wallAsUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Convert a hub-local calendar date + minutes-from-midnight to a UTC instant. */
export function etWallToUtc(dateEt: string, minutesFromMidnight: number): Date {
  const [year, month, day] = dateEt.split('-').map(Number);
  const guess = Date.UTC(year, month - 1, day, 0, minutesFromMidnight);
  const firstOffset = etOffsetMs(guess);
  let utc = guess - firstOffset;
  const secondOffset = etOffsetMs(utc);
  if (secondOffset !== firstOffset) utc = guess - secondOffset;
  return new Date(utc);
}

/** The hub-local calendar date ('YYYY-MM-DD') containing a UTC instant. */
export function etDateString(instant: Date): string {
  const parts = etParts.formatToParts(instant);
  const value = (type: string) => String(parts.find((part) => part.type === type)?.value ?? '').padStart(2, '0');
  return `${value('year')}-${value('month')}-${value('day')}`;
}

/** Weekday (0 = Sunday) of a calendar date — a property of the date itself. */
export function etDateWeekday(dateEt: string): number {
  const [year, month, day] = dateEt.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export interface ServiceSlot {
  startAt: string;
  endAt: string;
}

/**
 * Offered start times for one provider on one hub-local date: the day's
 * active windows for that weekday, stepped on the grid, each slot long
 * enough for the service, not overlapping a blocking appointment, and
 * not in the past.
 */
export function generateServiceSlots(input: {
  dateEt: string;
  windows: AvailabilityWindow[];
  durationMinutes: number;
  existing: BlockingInterval[];
  now: Date;
}): ServiceSlot[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dateEt)) return [];
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes <= 0) return [];
  const weekday = etDateWeekday(input.dateEt);
  const slots: ServiceSlot[] = [];
  const seen = new Set<string>();
  for (const window of input.windows) {
    if (window.weekday !== weekday) continue;
    for (
      let startMinutes = window.startMinutes;
      startMinutes + input.durationMinutes <= window.endMinutes;
      startMinutes += SLOT_GRID_MINUTES
    ) {
      const start = etWallToUtc(input.dateEt, startMinutes);
      const end = new Date(start.getTime() + input.durationMinutes * 60_000);
      if (start.getTime() <= input.now.getTime()) continue;
      const key = start.toISOString();
      if (seen.has(key)) continue;
      if (hasConflict(start.toISOString(), end.toISOString(), input.existing, input.now)) continue;
      seen.add(key);
      slots.push({ startAt: start.toISOString(), endAt: end.toISOString() });
    }
  }
  return slots.sort((a, b) => a.startAt.localeCompare(b.startAt));
}

/** Parse an 'HH:MM' or 'HH:MM:SS' time into minutes from midnight. */
export function timeToMinutes(value: string): number {
  const [hours, minutes] = String(value).split(':').map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}
