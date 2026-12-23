import { describe, expect, it } from 'vitest';
import {
  etDateString,
  etWallToUtc,
  generateServiceSlots,
  hasConflict,
  isBlockingBooking,
  quoteRoomCents,
  type BlockingInterval,
} from '@/lib/prestige-elevation/availability';

const NOW = new Date('2026-12-23T12:00:00.000Z');

function blocking(partial: Partial<BlockingInterval>): BlockingInterval {
  return {
    startAt: '2026-12-24T15:00:00.000Z',
    endAt: '2026-12-24T16:00:00.000Z',
    status: 'confirmed',
    createdAt: '2026-12-23T11:00:00.000Z',
    ...partial,
  };
}

describe('quoteRoomCents', () => {
  it('returns null when no rate is configured — never a guessed price', () => {
    expect(
      quoteRoomCents({
        hourlyRateCents: null,
        dailyRateCents: null,
        startAt: '2026-12-24T15:00:00.000Z',
        endAt: '2026-12-24T16:00:00.000Z',
      }),
    ).toBeNull();
  });

  it('bills whole hours, rounding partial hours up', () => {
    expect(
      quoteRoomCents({
        hourlyRateCents: 2500,
        dailyRateCents: null,
        startAt: '2026-12-24T15:00:00.000Z',
        endAt: '2026-12-24T16:30:00.000Z',
      }),
    ).toBe(5000);
  });

  it('uses whole days when only a daily rate exists', () => {
    expect(
      quoteRoomCents({
        hourlyRateCents: null,
        dailyRateCents: 12000,
        startAt: '2026-12-24T15:00:00.000Z',
        endAt: '2026-12-25T16:00:00.000Z',
      }),
    ).toBe(24000);
  });

  it('takes the cheaper of the hourly and daily totals when both exist', () => {
    expect(
      quoteRoomCents({
        hourlyRateCents: 2000,
        dailyRateCents: 10000,
        startAt: '2026-12-24T15:00:00.000Z',
        endAt: '2026-12-24T23:00:00.000Z',
      }),
    ).toBe(10000);
  });

  it('returns null for an invalid range', () => {
    expect(
      quoteRoomCents({
        hourlyRateCents: 2500,
        dailyRateCents: null,
        startAt: '2026-12-24T16:00:00.000Z',
        endAt: '2026-12-24T15:00:00.000Z',
      }),
    ).toBeNull();
  });
});

describe('isBlockingBooking / hasConflict', () => {
  it('confirmed bookings always block', () => {
    expect(isBlockingBooking(blocking({}), NOW)).toBe(true);
  });

  it('a fresh pending payment holds its slot', () => {
    expect(
      isBlockingBooking(blocking({ status: 'pending_payment', createdAt: '2026-12-23T11:50:00.000Z' }), NOW),
    ).toBe(true);
  });

  it('a stale pending payment releases its slot', () => {
    expect(
      isBlockingBooking(blocking({ status: 'pending_payment', createdAt: '2026-12-23T11:00:00.000Z' }), NOW),
    ).toBe(false);
  });

  it('cancelled and failed bookings never block', () => {
    expect(isBlockingBooking(blocking({ status: 'cancelled' }), NOW)).toBe(false);
    expect(isBlockingBooking(blocking({ status: 'payment_failed' }), NOW)).toBe(false);
  });

  it('detects an overlapping conflict and allows a back-to-back booking', () => {
    const existing = [blocking({})];
    expect(hasConflict('2026-12-24T15:30:00.000Z', '2026-12-24T16:30:00.000Z', existing, NOW)).toBe(true);
    expect(hasConflict('2026-12-24T16:00:00.000Z', '2026-12-24T17:00:00.000Z', existing, NOW)).toBe(false);
  });
});

describe('hub-local time conversion', () => {
  it('converts a winter (EST) wall time to UTC', () => {
    // Dec 24, 2026, 10:00 a.m. Indianapolis = 15:00 UTC (UTC-5).
    expect(etWallToUtc('2026-12-24', 600).toISOString()).toBe('2026-12-24T15:00:00.000Z');
  });

  it('converts a summer (EDT) wall time to UTC', () => {
    // Jul 15, 2026, 10:00 a.m. Indianapolis = 14:00 UTC (UTC-4).
    expect(etWallToUtc('2026-07-15', 600).toISOString()).toBe('2026-07-15T14:00:00.000Z');
  });

  it('names the hub-local date containing an instant', () => {
    // 04:30 UTC in December is 11:30 p.m. the previous day in Indianapolis.
    expect(etDateString(new Date('2026-12-24T04:30:00.000Z'))).toBe('2026-12-23');
    expect(etDateString(new Date('2026-12-24T15:00:00.000Z'))).toBe('2026-12-24');
  });
});

describe('generateServiceSlots', () => {
  // Thursday Dec 24, 2026. Window 9:00–12:00 ET = 14:00–17:00 UTC.
  const windows = [{ weekday: 4, startMinutes: 540, endMinutes: 720 }];

  it('offers grid slots that fit the service inside the window', () => {
    const slots = generateServiceSlots({
      dateEt: '2026-12-24',
      windows,
      durationMinutes: 60,
      existing: [],
      now: NOW,
    });
    expect(slots.map((slot) => slot.startAt)).toEqual([
      '2026-12-24T14:00:00.000Z',
      '2026-12-24T14:30:00.000Z',
      '2026-12-24T15:00:00.000Z',
      '2026-12-24T15:30:00.000Z',
      '2026-12-24T16:00:00.000Z',
    ]);
  });

  it('removes slots that overlap an existing appointment', () => {
    const slots = generateServiceSlots({
      dateEt: '2026-12-24',
      windows,
      durationMinutes: 60,
      existing: [blocking({})], // 15:00–16:00 UTC confirmed
      now: NOW,
    });
    expect(slots.map((slot) => slot.startAt)).toEqual([
      '2026-12-24T14:00:00.000Z',
      '2026-12-24T16:00:00.000Z',
    ]);
  });

  it('offers nothing on a weekday with no window', () => {
    const slots = generateServiceSlots({
      dateEt: '2026-12-25', // Friday
      windows,
      durationMinutes: 60,
      existing: [],
      now: NOW,
    });
    expect(slots).toEqual([]);
  });

  it('offers nothing in the past', () => {
    const slots = generateServiceSlots({
      dateEt: '2026-12-24',
      windows,
      durationMinutes: 60,
      existing: [],
      now: new Date('2026-12-24T16:30:00.000Z'),
    });
    expect(slots).toEqual([]);
  });
});
