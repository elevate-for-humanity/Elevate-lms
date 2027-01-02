import { beforeEach, describe, expect, it, vi } from 'vitest';
const { sendEmail, enqueueNotification } = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  enqueueNotification: vi.fn(),
}));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail }));
vi.mock('@/lib/notifications', () => ({ enqueueNotification }));
import { notifyAdminOfCheckoutStarted } from '@/lib/billing/notify-checkout-started';

function database({ outboxAlready = false, emailAlready = false } = {}) {
  return {
    from: vi.fn((table: string) => {
      const result =
        table === 'notification_outbox'
          ? { data: outboxAlready ? [{ id: 'outbox-1' }] : [], error: null }
          : { data: emailAlready ? [{ id: 'mail-1' }] : [], error: null };
      const chain: any = {};
      for (const method of ['select', 'eq']) chain[method] = vi.fn(() => chain);
      chain.limit = vi.fn(async () => result);
      return chain;
    }),
  };
}

const notice = {
  enrollmentId: 'enrollment-1',
  studentName: '<Student>',
  studentEmail: 'student@example.com',
  programTitle: 'CDL Training',
  programSlug: 'cdl-training',
  fundingSource: 'self_pay',
  amountCents: 60000,
  totalTuitionCents: 550000,
  paymentPlan: 'installments',
  providerInvoiceId: 'qb-invoice-1',
  checkoutKind: 'paid_checkout' as const,
};

describe('checkout-started admin notification', () => {
  beforeEach(() => {
    sendEmail.mockReset();
    sendEmail.mockResolvedValue({ success: true });
    enqueueNotification.mockReset();
    enqueueNotification.mockResolvedValue('outbox-row-1');
    delete process.env.ADMISSIONS_NOTIFICATION_EMAIL;
    delete process.env.ADMIN_EMAIL;
  });

  it('enqueues an admin_alert outbox row and sends the admissions email', async () => {
    const result = await notifyAdminOfCheckoutStarted(database(), notice);
    expect(result).toEqual({ outboxEnqueued: true, emailSent: true, deduped: false });

    expect(enqueueNotification).toHaveBeenCalledOnce();
    const enqueued = enqueueNotification.mock.calls[0][0];
    expect(enqueued.toEmail).toBe('elevate4humanityedu@gmail.com');
    expect(enqueued.templateKey).toBe('admin_alert');
    expect(enqueued.entityType).toBe('program_enrollment');
    expect(enqueued.entityId).toBe('enrollment-1');
    expect(enqueued.templateData.alert_type).toBe('Checkout Started');
    expect(enqueued.templateData.details).toContain('Funding source: self_pay');
    expect(enqueued.templateData.details).toContain('Amount at checkout: $600.00');

    expect(sendEmail).toHaveBeenCalledOnce();
    const message = sendEmail.mock.calls[0][0];
    expect(message.to).toBe('elevate4humanityedu@gmail.com');
    expect(message.subject).toContain('[enrollment-1]');
    expect(message.html).toContain('&lt;Student&gt;');
    expect(message.html).toContain('student@example.com');
    expect(message.html).toContain('CDL Training');
    expect(message.html).toContain('self_pay');
    expect(message.html).toContain('$600.00');
    expect(message.html).toContain('no payment has been confirmed yet');
  });

  it('dedupes per enrollment: prior outbox row and accepted email suppress both legs', async () => {
    const result = await notifyAdminOfCheckoutStarted(
      database({ outboxAlready: true, emailAlready: true }),
      notice,
    );
    expect(result).toEqual({ outboxEnqueued: false, emailSent: false, deduped: true });
    expect(enqueueNotification).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('never throws when both transports fail, so a checkout can never fail on notification', async () => {
    enqueueNotification.mockRejectedValue(new Error('Outbox unavailable'));
    sendEmail.mockResolvedValue({ success: false, error: 'Transport unavailable' });
    const result = await notifyAdminOfCheckoutStarted(database(), notice);
    expect(result).toEqual({ outboxEnqueued: false, emailSent: false, deduped: false });
  });

  it('still sends the email leg when the outbox enqueue returns no id', async () => {
    enqueueNotification.mockResolvedValue(null);
    const result = await notifyAdminOfCheckoutStarted(database(), notice);
    expect(result.outboxEnqueued).toBe(false);
    expect(result.emailSent).toBe(true);
    expect(sendEmail).toHaveBeenCalledOnce();
  });
});
