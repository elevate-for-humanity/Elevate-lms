import { expect, it, vi } from 'vitest';
import {
  alertPresentation,
  EMAIL_ALERT_BODY_MAX_CHARS,
  EMAIL_ALERT_PREVIEW_MAX_CHARS,
} from '@/lib/notifications/pwa-alert-settings';
import { notifyParisMailResult } from '@/lib/email/paris-mail-notification';
it('shows the authorized sender, subject and stored preview without leaking the unselected full body', () => {
  expect(
    alertPresentation(
      {
        metadata: {
          sender_email: 'andrew@epa.gov',
          mailbox_address: 'testing@elevateforhumanity.org',
          subject: 'Application review',
          preview: 'Your application is under review',
        },
        text_body: 'private details',
      },
      'email',
    ),
  ).toEqual({
    title: 'New email from andrew@epa.gov',
    body: 'Application review · Your application is under review',
  });
  const preview = alertPresentation({
    metadata: { sender_email: 'andrew@epa.gov', subject: 'Application review', preview: 'Short authorized preview' },
    text_body: 'Confidential extended message',
  }, 'email');
  expect(preview.body).toContain('Short authorized preview');
  expect(preview.body).not.toContain('Confidential extended message');
});
it('distinguishes PARIS sent and failed replies and strips control characters', () => {
  expect(
    alertPresentation(
      { metadata: { email_status: 'sent', recipient: 'Andrew', subject: 'EPA\nreview\u202e' } },
      'email',
    ),
  ).toEqual({ title: 'PARIS replied to Andrew', body: 'EPA review' });
  expect(
    alertPresentation(
      { metadata: { email_status: 'failed', recipient: 'Andrew', subject: 'EPA' } },
      'email',
    ).title,
  ).toBe('PARIS reply failed to Andrew');
});
it('carries a typical interoffice message in full so it can be read in the notification', () => {
  const sentence = 'Your class schedule for next week is ready to review.';
  const messageText = Array(22).fill(sentence).join(' ');
  expect(messageText.length).toBeGreaterThan(1100);
  expect(messageText.length).toBeLessThan(1300);
  expect(
    alertPresentation(
      {
        metadata: {
          sender_name: 'Andrew',
          subject: 'Schedule',
          preview: messageText,
          mailbox_address: 'info@elevateforhumanity.org',
        },
      },
      'email',
    ),
  ).toEqual({ title: 'New email from Andrew', body: `Schedule · ${messageText}` });
});
it('truncates a very long message at the body cap on a word boundary', () => {
  const longText = Array(1000).fill('word').join(' ');
  expect(longText.length).toBeGreaterThan(4900);
  const result = alertPresentation(
    { metadata: { sender_email: 'andrew@epa.gov', subject: 'Long', preview: longText } },
    'email',
  );
  expect(result.title).toBe('New email from andrew@epa.gov');
  const previewPart = result.body.slice('Long · '.length);
  expect(previewPart.length).toBeLessThanOrEqual(EMAIL_ALERT_BODY_MAX_CHARS + 1);
  expect(previewPart.endsWith('word…')).toBe(true);
  expect(previewPart).not.toMatch(/wor…$/);
});
it('shows the PARIS reply text after the subject, like any other email alert', () => {
  expect(
    alertPresentation(
      {
        metadata: {
          email_status: 'sent',
          recipient: 'Andrew',
          subject: 'Re: EPA review',
          preview: 'Your EPA review is complete and your certificate is attached.',
        },
      },
      'email',
    ),
  ).toEqual({
    title: 'PARIS replied to Andrew',
    body: 'Re: EPA review · Your EPA review is complete and your certificate is attached.',
  });
});
it('preserves details on older incoming notifications', () => {
  expect(
    alertPresentation({ message: 'From EPA · To testing · Application' }, 'email').body,
  ).toContain('From EPA');
});
it('notifies only mailbox members with a stable deduplication key after a terminal result', async () => {
  const upsert = vi.fn(async () => ({ error: null }));
  const db = {
    from: (table: string) =>
      table === 'notifications'
        ? { upsert }
        : {
            select: () => ({
              eq: async () => ({
                data: [{ user_id: 'owner' }, { user_id: 'owner' }, { user_id: 'holder' }],
                error: null,
              }),
            }),
          },
  };
  await notifyParisMailResult(db as any, {
    messageId: 'reply1',
    mailboxId: 'admissions',
    mailboxAddress: 'admissions@elevateforhumanity.org',
    recipient: 'applicant@example.org',
    subject: 'Interview',
    status: 'failed',
  });
  const [rows, options] = upsert.mock.calls[0] as any;
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    user_id: 'owner',
    idempotency_key: 'email:paris-reply:reply1:owner',
    title: 'PARIS email reply failed',
    metadata: { email_status: 'failed' },
  });
  expect(options.ignoreDuplicates).toBe(true);
});
it('stores the reply text as a long preview, capped for the notification payload', async () => {
  const upsert = vi.fn(async () => ({ error: null }));
  const db = {
    from: (table: string) =>
      table === 'notifications'
        ? { upsert }
        : {
            select: () => ({
              eq: async () => ({ data: [{ user_id: 'owner' }], error: null }),
            }),
          },
  };
  const replyText = Array(500).fill('word').join(' ');
  expect(replyText.length).toBeGreaterThan(2400);
  await notifyParisMailResult(db as any, {
    messageId: 'reply2',
    mailboxId: 'admissions',
    mailboxAddress: 'admissions@elevateforhumanity.org',
    recipient: 'applicant@example.org',
    subject: 'Interview',
    status: 'sent',
    preview: replyText,
  });
  const [rows] = upsert.mock.calls[0] as any;
  expect(rows[0].metadata.preview).toHaveLength(EMAIL_ALERT_PREVIEW_MAX_CHARS);
  expect(rows[0].metadata.preview.startsWith('word word')).toBe(true);
});
