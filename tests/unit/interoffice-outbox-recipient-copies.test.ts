import { expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ copy: vi.fn(), send: vi.fn(), sequence: 0, direct: false }));
vi.mock('@/lib/email/communication-inbound', () => ({
  storeInboundCommunicationEmail: mocks.copy,
}));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: mocks.send }));
vi.mock('@/lib/email/paris-mail-notification', () => ({ notifyParisMailResult: vi.fn() }));
vi.mock('@/lib/certificates/enrollment-issuance', () => ({
  enrollmentCertificateAttachments: async () => undefined,
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      let action = 'select';
      let owner = '';
      let kind = '';
      let excludeOwnerFollowups = false;
      const result = () => ({
        data:
          table === 'communication_email_outbox'
            ? action === 'select'
              ? [
                  {
                    id: 'delivery-one',
                    campaign_key: 'campaign-shared',
                    recipient_email: 'one@example.org',
                    mailbox_id: 'admissions',
                    user_id: 'one',
                    subject: 'Welcome',
                    body: 'For one',
                  },
                  {
                    id: 'delivery-two',
                    campaign_key: 'campaign-shared',
                    recipient_email: 'two@example.org',
                    mailbox_id: 'admissions',
                    user_id: 'two',
                    subject: 'Welcome',
                    body: 'For two',
                  },
                  ...(!excludeOwnerFollowups ? [{ id: 'owner-followup', campaign_key: 'paris-followup-previous', recipient_email: 'followup@example.org', mailbox_id: 'admissions', user_id: 'followup', subject: 'Followup', body: 'Owner review required' }] : []),
                ]
              : [{ id: 'claimed' }]
            : table === 'communication_email_mailboxes'
              ? [{ address: 'shared-shop@example.org' }]
              : table === 'communication_email_mailbox_members'
                ? [{ mailbox_id: 'shared-shop' }]
                : [],
        error: null,
      });
      const query: any = { then: (resolve: any) => Promise.resolve(result()).then(resolve) };
      for (const method of ['select', 'limit', 'order'])
        query[method] = () => query;
      for (const method of ['update', 'insert'])
        query[method] = () => {
          action = method;
          return query;
        };
      query.or = (filter: string) => {
        expect(table).toBe('communication_email_outbox');
        expect(filter).toBe('campaign_key.is.null,campaign_key.not.like.paris-followup-*');
        excludeOwnerFollowups = true;
        return query;
      };
      query.eq = (field: string, value: string) => {
        if (field === 'owner_user_id') owner = value;
        if (field === 'mailbox_kind') kind = value;
        return query;
      };
      query.maybeSingle = async () => ({
        data: owner && kind === 'individual' ? { address: mocks.direct ? `${owner}@example.org` : `${owner}@elevateforhumanity.org` } : null,
        error: null,
      });
      query.single = async () => ({
        data:
          table === 'communication_email_mailboxes'
            ? { address: 'admissions@example.org', display_name: 'Admissions' }
            : { id: `record-${++mocks.sequence}` },
        error: null,
      });
      return query;
    },
  }),
}));
import { processInterofficeOutbox } from '@/lib/email/interoffice-outbox';
it('keeps each campaign copy in its recipient’s individual inbox', async () => {
  mocks.send.mockResolvedValue({ success: true, data: { messageId: 'accepted' } });
  mocks.copy.mockResolvedValue({ stored: true, mailboxCount: 1 });
  expect(await processInterofficeOutbox()).toMatchObject({ sent: 2, failed: 0 });
  expect(mocks.copy).toHaveBeenCalledTimes(2);
  expect(mocks.send).toHaveBeenCalledTimes(2);
  expect(mocks.copy.mock.calls[0][0]).toMatchObject({
    envelopeRecipients: ['one@elevateforhumanity.org'],
    eventId: 'outbox-copy:delivery-one',
    text: 'For one',
  });
  expect(mocks.copy.mock.calls[1][0]).toMatchObject({
    envelopeRecipients: ['two@elevateforhumanity.org'],
    eventId: 'outbox-copy:delivery-two',
    text: 'For two',
  });
  expect(mocks.copy.mock.calls[0][1]).toEqual({
    internalCopy: true,
    applicantEmail: 'one@example.org',
  });
  expect(mocks.copy.mock.calls[1][1]).toEqual({
    internalCopy: true,
    applicantEmail: 'two@example.org',
  });
});

it('does not create a local copy when SendGrid is already delivering to the personal inbox address', async () => {
  mocks.direct = true;
  mocks.copy.mockClear();
  try {
    expect(await processInterofficeOutbox()).toMatchObject({ sent: 2, failed: 0 });
    expect(mocks.copy).not.toHaveBeenCalled();
  } finally {
    mocks.direct = false;
  }
});
