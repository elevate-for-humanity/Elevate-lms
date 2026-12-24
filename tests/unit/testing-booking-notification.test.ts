import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sendEmail } = vi.hoisted(() => ({ sendEmail: vi.fn() }));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail }));

import { notifyAdminOfTestingBooking } from '@/lib/billing/notify-testing-booking';

const booking = {
  exam_name: 'Universal (All Sections)',
  first_name: 'Ada',
  last_name: 'Testtaker',
  email: 'ada@example.com',
  participant_count: 1,
  confirmation_code: 'AB12CD34',
  slot_id: 'slot-1',
};
const slot = {
  start_time: '2026-12-26T15:30:00.000Z',
  end_time: '2026-12-26T18:00:00.000Z',
  location: 'Elevate Testing Center — Indianapolis, IN',
};

function database({ priorAlert = false, priorEmail = false, alertError = false } = {}) {
  const insertedAlerts: any[] = [];
  const db = {
    insertedAlerts,
    from: vi.fn((table: string) => {
      if (table === 'admin_alerts') {
        const chain: any = {};
        for (const method of ['select', 'eq']) chain[method] = vi.fn(() => chain);
        chain.limit = vi.fn(async () => ({
          data: priorAlert ? [{ id: 'alert-1' }] : [],
          error: null,
        }));
        chain.insert = vi.fn(async (row: any) => {
          if (alertError) return { error: { message: 'alert insert failed' } };
          insertedAlerts.push(row);
          return { error: null };
        });
        return chain;
      }
      // email_logs
      const chain: any = {};
      for (const method of ['select', 'eq']) chain[method] = vi.fn(() => chain);
      chain.limit = vi.fn(async () => ({
        data: priorEmail ? [{ id: 'mail-1' }] : [],
        error: null,
      }));
      return chain;
    }),
  };
  return db;
}

describe('testing booking admin notification', () => {
  beforeEach(() => {
    sendEmail.mockReset();
    sendEmail.mockResolvedValue({ success: true });
  });

  it('records a durable admin alert and emails the Testing Center inbox', async () => {
    const db = database();
    await notifyAdminOfTestingBooking(db as any, 'invoice-1', booking, slot);
    expect(db.insertedAlerts).toHaveLength(1);
    expect(db.insertedAlerts[0]).toMatchObject({
      alert_type: 'testing_booking_confirmed',
      severity: 'info',
    });
    expect(db.insertedAlerts[0].message).toContain('Universal (All Sections)');
    expect(db.insertedAlerts[0].message).toContain('AB12CD34');
    expect(db.insertedAlerts[0].metadata).toMatchObject({
      billing_invoice_id: 'invoice-1',
      confirmation_code: 'AB12CD34',
      slot_id: 'slot-1',
    });
    expect(sendEmail).toHaveBeenCalledOnce();
    const message = sendEmail.mock.calls[0][0];
    expect(message.to).toBe('testing@elevateforhumanity.org');
    expect(message.subject).toContain('AB12CD34');
    expect(message.subject).toContain('[invoice-1]');
    expect(message.html).toContain('Ada Testtaker');
  });

  it('does not duplicate the alert or the email on a fulfillment retry', async () => {
    const db = database({ priorAlert: true, priorEmail: true });
    await notifyAdminOfTestingBooking(db as any, 'invoice-1', booking, slot);
    expect(db.insertedAlerts).toHaveLength(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('still lands the durable alert when the email transport fails, and fails so the worker retries the email', async () => {
    sendEmail.mockResolvedValue({ success: false, error: 'Transport unavailable' });
    const db = database();
    await expect(notifyAdminOfTestingBooking(db as any, 'invoice-1', booking, slot)).rejects.toThrow(
      'Transport unavailable',
    );
    expect(db.insertedAlerts).toHaveLength(1);
  });

  it('fails before emailing when the alert insert fails', async () => {
    const db = database({ alertError: true });
    await expect(notifyAdminOfTestingBooking(db as any, 'invoice-1', booking, slot)).rejects.toThrow(
      'alert insert failed',
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
