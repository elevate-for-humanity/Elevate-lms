import { describe, expect, it } from 'vitest';
import {
  approvedOjlHoursFromEntries,
  creditedHoursTotal,
} from '@/lib/apprenticeship/hours-summary';

describe('admin apprenticeships canonical hours (T8)', () => {
  const entries = [
    { user_id: 'jordan', program_slug: 'barber-apprenticeship', status: 'approved', source_type: 'timeclock', accepted_hours: 1000, hours_claimed: 1000 },
    { user_id: 'jordan', program_slug: 'barber-apprenticeship', status: 'approved', source_type: 'host_shop', accepted_hours: null, hours_claimed: 199.03 },
    { user_id: 'jordan', program_slug: 'barber-apprenticeship', status: 'pending', source_type: 'ojl', accepted_hours: 500, hours_claimed: 500 },
    { user_id: 'jordan', program_slug: 'barber-apprenticeship', status: 'approved', source_type: 'rti', accepted_hours: 260, hours_claimed: 260 },
    { user_id: 'someone-else', program_slug: 'barber-apprenticeship', status: 'approved', source_type: 'ojl', accepted_hours: 50, hours_claimed: 50 },
  ];

  it('sums only approved OJL-source entries for the apprentice (portal computation)', () => {
    expect(approvedOjlHoursFromEntries(entries, 'jordan', 'barber-apprenticeship')).toBe(1199.03);
  });

  it('Jordan White scenario: 1,199.03 approved OJL + 349.51 verified transfer = 1,548.54 (not 1549.03/260)', () => {
    const approved = approvedOjlHoursFromEntries(entries, 'jordan', 'barber-apprenticeship');
    expect(
      creditedHoursTotal({ approvedOjlHours: approved, transferHours: 349.51, transferHoursVerified: true }),
    ).toBe(1548.54);
  });

  it('unverified transfer hours are excluded', () => {
    expect(
      creditedHoursTotal({ approvedOjlHours: 1199.03, transferHours: 349.51, transferHoursVerified: false }),
    ).toBe(1199.03);
  });
});
