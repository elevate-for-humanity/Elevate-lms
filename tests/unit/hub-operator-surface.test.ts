import { describe, expect, it } from 'vitest';
import {
  OPERATOR_MODULES,
  OPERATOR_MODULE_KEYS,
  OPERATOR_DASHBOARD_ROLES,
  OPERATOR_GRANT_ADMIN_ROLES,
  OPERATOR_WITHHELD,
  visibleModules,
  activeModules,
  isModuleActive,
} from '@/lib/hub-operator/modules';
import {
  deriveHolderEarning,
  deriveRecruitingEarning,
  computeEarningsTotals,
  RECRUITING_RATE_CENTS,
  HOLDER_RATE_CENTS,
} from '@/lib/hub-operator/earnings';
import { buildHubBookingAlert, buildTenantLeadAlert } from '@/lib/hub-operator/notifications';
import {
  parseRoomPayload,
  parseServicePayload,
  parseProviderPayload,
  parseWindowPayload,
  isError,
} from '@/lib/hub-operator/validation';

const ALL_KEYS = [...OPERATOR_MODULE_KEYS];
const OPERATOR_ID = 'efe101d6-e673-41ab-ad46-cd0084bca20a';

describe('operator module grant math', () => {
  it('registers exactly the owner-approved module set as amended', () => {
    expect(OPERATOR_MODULE_KEYS).toEqual([
      'hub_operations',
      'hub_totals',
      'hub_promotion',
      'website',
      'applications',
      'vouchers',
      'program_holders',
      'sites_oversight',
      'students',
      'mail_calendar',
      'earnings',
    ]);
    expect(OPERATOR_MODULES.every((module) => module.href.startsWith('/hub-operator'))).toBe(true);
  });

  it('shows granted modules but activates none until the NDA is signed', () => {
    expect(visibleModules(ALL_KEYS)).toHaveLength(ALL_KEYS.length);
    expect(activeModules(ALL_KEYS, false)).toEqual([]);
    expect(activeModules(ALL_KEYS, true)).toHaveLength(ALL_KEYS.length);
    expect(isModuleActive(ALL_KEYS, false, 'hub_operations')).toBe(false);
    expect(isModuleActive(ALL_KEYS, true, 'hub_operations')).toBe(true);
  });

  it('keeps an ungranted module invisible and unreachable', () => {
    const granted = ALL_KEYS.filter((key) => key !== 'earnings');
    expect(visibleModules(granted).some((module) => module.key === 'earnings')).toBe(false);
    expect(isModuleActive(granted, true, 'earnings')).toBe(false);
  });

  it('drops unknown grant keys so a retired module never renders', () => {
    const visible = visibleModules(['hub_operations', 'platform_finance', 'role_admin']);
    expect(visible.map((module) => module.key)).toEqual(['hub_operations']);
  });

  it('withholds finance, amounts, credentials and role administration — no grant keys exist for them', () => {
    const labels = OPERATOR_WITHHELD.map((item) => item.label).join(' ');
    expect(labels).toMatch(/dollar amounts/i);
    expect(labels).toMatch(/revenue/i);
    expect(labels).toMatch(/Credentials/i);
    expect(labels).toMatch(/Role administration/i);
    for (const key of OPERATOR_MODULE_KEYS) {
      expect(key).not.toMatch(/finance|revenue|credential|secret|role|quickbooks|payroll/);
    }
  });
});

describe('operator role allowlist walk', () => {
  it('admits the operator staff role and grant-admin roles, and nothing broader by default', () => {
    expect(OPERATOR_DASHBOARD_ROLES).toEqual(['staff', 'admin', 'super_admin']);
    expect(OPERATOR_DASHBOARD_ROLES).toContain('staff'); // Paul's role reaches the dashboard
    expect(OPERATOR_GRANT_ADMIN_ROLES).toEqual(['admin', 'super_admin']);
    expect(OPERATOR_GRANT_ADMIN_ROLES).not.toContain('staff'); // the operator cannot grant himself modules
    for (const outsider of ['student', 'program_holder', 'employer', 'host_shop', 'instructor']) {
      expect(OPERATOR_DASHBOARD_ROLES).not.toContain(outsider as never);
    }
  });

  it('view-as resolves to the operator module set, not the viewer’s', () => {
    // The view-as context loads the target operator's grants; the module
    // math below is what both Paul and Elizabeth (viewing as Paul) see.
    const paulGrants = ['hub_operations', 'website'];
    const asPaul = visibleModules(paulGrants).map((module) => module.key);
    expect(asPaul).toEqual(['hub_operations', 'website']);
    expect(isModuleActive(paulGrants, true, 'applications')).toBe(false);
    expect(isModuleActive(paulGrants, true, 'website')).toBe(true);
  });
});

function enrollment(overrides: Record<string, unknown> = {}) {
  return {
    id: 'enroll-1',
    user_id: 'student-1',
    student_id: null,
    full_name: 'Test Student',
    email: 'student@example.com',
    status: 'active',
    completed_at: null,
    completion_date: null,
    enrolled_at: '2026-12-01T00:00:00Z',
    start_date: null,
    student_start_date: '2026-12-05T00:00:00Z',
    created_at: '2026-12-01T00:00:00Z',
    voucher_issued_date: null,
    funding_source: null,
    funding_pathway: null,
    agreement_signed: null,
    payout_status: null,
    payout_paid_date: null,
    program_holder_id: null,
    assigned_staff_id: null,
    ...overrides,
  } as never;
}

describe('earnings derivation', () => {
  it('holder entry is $1,000 split half up front and half on completion', () => {
    const entry = deriveHolderEarning(enrollment());
    expect(entry.kind).toBe('holder');
    expect(entry.amountCents).toBe(HOLDER_RATE_CENTS);
    expect(HOLDER_RATE_CENTS).toBe(100_000);
    expect(entry.upfront).toEqual({ amountCents: 50_000, status: 'accrued' });
    expect(entry.completion).toEqual({ amountCents: 50_000, status: 'accrued' });
    expect(entry.status).toBe('accrued');
  });

  it('holder up-front half follows the enrollment payout status', () => {
    expect(deriveHolderEarning(enrollment({ payout_status: 'pending' })).upfront?.status).toBe('payable');
    expect(deriveHolderEarning(enrollment({ payout_status: 'due' })).upfront?.status).toBe('payable');
    expect(deriveHolderEarning(enrollment({ payout_status: 'overdue' })).upfront?.status).toBe('payable');
    const paid = deriveHolderEarning(enrollment({ payout_status: 'paid' }));
    expect(paid.status).toBe('paid');
    expect(paid.completion?.status).toBe('paid');
  });

  it('holder completion half becomes payable only when the enrollment is completed', () => {
    const done = deriveHolderEarning(enrollment({ status: 'completed' }));
    expect(done.completion?.status).toBe('payable');
    expect(done.status).toBe('payable');
    const inProgress = deriveHolderEarning(enrollment({ status: 'active' }));
    expect(inProgress.completion?.status).toBe('accrued');
  });

  it('recruiting entry requires assignment to the operator AND a voucher approval event', () => {
    expect(RECRUITING_RATE_CENTS).toBe(50_000);
    expect(deriveRecruitingEarning(enrollment({ assigned_staff_id: OPERATOR_ID }), OPERATOR_ID)).toBeNull();
    expect(
      deriveRecruitingEarning(enrollment({ voucher_issued_date: '2026-12-10' }), OPERATOR_ID),
    ).toBeNull();
    expect(
      deriveRecruitingEarning(
        enrollment({ assigned_staff_id: 'someone-else', voucher_issued_date: '2026-12-10' }),
        OPERATOR_ID,
      ),
    ).toBeNull();
    const entry = deriveRecruitingEarning(
      enrollment({
        assigned_staff_id: OPERATOR_ID,
        voucher_issued_date: '2026-12-10',
        funding_pathway: 'ESCO',
        agreement_signed: true,
      }),
      OPERATOR_ID,
    );
    expect(entry).not.toBeNull();
    expect(entry!.amountCents).toBe(50_000);
    expect(entry!.eventLabel).toBe('ESCO voucher approved');
    expect(entry!.eventDate).toBe('2026-12-10');
  });

  it('totals separate earned, paid and outstanding', () => {
    const totals = computeEarningsTotals([
      { amountCents: 100_000, status: 'paid' },
      { amountCents: 50_000, status: 'accrued' },
      { amountCents: 100_000, status: 'payable' },
    ]);
    expect(totals).toEqual({ earnedCents: 250_000, paidCents: 100_000, outstandingCents: 150_000 });
    expect(computeEarningsTotals([])).toEqual({ earnedCents: 0, paidCents: 0, outstandingCents: 0 });
  });
});

describe('notification payloads', () => {
  it('hub booking alert carries the booking facts on the admin_alerts pattern', () => {
    const alert = buildHubBookingAlert({
      kind: 'room',
      bookingId: 'booking-1',
      event: 'created',
      bookerName: 'Jamie Booker',
      bookerEmail: 'jamie@example.com',
      startAt: '2026-12-28T15:00:00Z',
      endAt: '2026-12-28T17:00:00Z',
      label: 'Room One',
      status: 'pending_payment',
    });
    expect(alert.alert_type).toBe('hub_booking');
    expect(alert.message).toContain('Room One');
    expect(alert.message).toContain('Jamie Booker');
    expect(alert.metadata.booking_id).toBe('booking-1');
    expect(alert.metadata.booking_kind).toBe('room');
  });

  it('tenant lead alert carries the site owner so the right operator is notified', () => {
    const alert = buildTenantLeadAlert({
      websiteId: 'site-1',
      ownerUserId: OPERATOR_ID,
      siteName: "Paul McIntosh's site",
      leadName: 'New Lead',
      leadEmail: 'lead@example.com',
      sourcePath: '/contact',
    });
    expect(alert.alert_type).toBe('tenant_site_lead');
    expect(alert.metadata.owner_user_id).toBe(OPERATOR_ID);
    expect(alert.metadata.website_id).toBe('site-1');
    expect(alert.message).toContain('New Lead');
  });
});

describe('operator write validation', () => {
  it('room payload slugifies the name and parses amenities and rates', () => {
    const payload = parseRoomPayload({
      name: 'Focus Room!',
      amenities: 'Whiteboard, TV ,  Coffee',
      hourlyRateCents: 2500,
      dailyRateCents: null,
      capacity: 6,
    });
    expect(isError(payload)).toBe(false);
    if (!isError(payload)) {
      expect(payload.slug).toBe('focus-room');
      expect(payload.amenities).toEqual(['Whiteboard', 'TV', 'Coffee']);
      expect(payload.hourly_rate_cents).toBe(2500);
      expect(payload.daily_rate_cents).toBeNull();
      expect(payload.is_active).toBe(true);
    }
  });

  it('room payload rejects a missing name and negative rates', () => {
    expect(isError(parseRoomPayload({ name: '' }))).toBe(true);
    expect(isError(parseRoomPayload({ name: 'Room', hourlyRateCents: -5 }))).toBe(true);
  });

  it('service payload requires a positive duration', () => {
    expect(isError(parseServicePayload({ name: 'Cut', durationMinutes: 0 }))).toBe(true);
    const payload = parseServicePayload({ name: 'Barber Cut', durationMinutes: 45, priceCents: 3000 });
    expect(isError(payload)).toBe(false);
    if (!isError(payload)) {
      expect(payload.slug).toBe('barber-cut');
      expect(payload.duration_minutes).toBe(45);
    }
  });

  it('provider payload accepts an empty availability set as a valid state', () => {
    const payload = parseProviderPayload({ displayName: 'Pat Provider', windows: [] });
    expect(isError(payload)).toBe(false);
    if (!isError(payload)) expect(payload.windows).toEqual([]);
  });

  it('window payload validates weekday and ordering', () => {
    expect(isError(parseWindowPayload({ weekday: 7, startTime: '09:00', endTime: '10:00' }))).toBe(true);
    expect(isError(parseWindowPayload({ weekday: 1, startTime: '10:00', endTime: '09:00' }))).toBe(true);
    const window = parseWindowPayload({ weekday: 2, startTime: '09:00', endTime: '17:00' });
    expect(isError(window)).toBe(false);
    if (!isError(window)) {
      expect(window.start_time).toBe('09:00');
      expect(window.end_time).toBe('17:00');
    }
  });
});
