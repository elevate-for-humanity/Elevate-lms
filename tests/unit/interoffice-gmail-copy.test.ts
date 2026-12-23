import { beforeEach, describe, expect, it, vi } from 'vitest';
const { state, route, send } = vi.hoisted(() => ({
  state: { messages: [] as any[], threads: [] as any[], mailboxes: [] as any[], notifications: [] as any[], attachments: [] as any[] },
  route: vi.fn(),
  send: vi.fn(),
}));
vi.mock('@/lib/email/program-conversation-routing', async (original) => ({
  ...(await original<any>()),
  programConversationRoute: route,
}));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: send }));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    storage: { from: () => ({ upload: async () => ({ error: null }) }) },
    from: (table: string) => {
      let inserted: any;
      let requested: string[] | null = null;
      let address: string | null = null;
      let messageEvent: string | null = null;
      let messageUpdate: Record<string, string> | null = null;
      const query: any = {
        select: () => query,
        eq: (key: string, value: any) => { if (key === 'address') address = value;
          if (key === 'inbound_event_id') messageEvent = value;
          if (key === 'id' && table === 'communication_email_messages' && messageUpdate) {
            const message = state.messages.find(row => row.id === value);
            if (message) Object.assign(message, messageUpdate);
          }
          return query; },
        order: () => query,
        limit: () => query,
        lte: () => query,
        in: (key: string, values: string[]) => { if (key === 'address') requested = values; return query; },
        insert: (row: any) => {
          inserted = row;
          if (table === 'communication_email_messages') state.messages.push(row);
          else state.threads.push(row);
          return query;
        },
        upsert: (rows: any) => {
          if (table === 'notifications') state.notifications.push(...rows);
          if (table === 'communication_email_attachments') state.attachments.push(rows);
          return query;
        },
        update: (value: Record<string, string>) => { messageUpdate = value; return query; },
        maybeSingle: async () => ({ data: table === 'communication_email_mailboxes' ? state.mailboxes.find(row => row.address === address) || null : table === 'communication_email_messages' ? state.messages.find(row => row.inbound_event_id === messageEvent) || null : null }),
        single: async () => ({
          data: table === 'communication_email_mailboxes'
            ? state.mailboxes.find(row => row.address === address)
            : table === 'communication_email_folders'
              ? { id: 'routing-review' }
              : { id: `thread-${inserted.mailbox_id}`, message_count: 0 },
          error: null,
        }),
        then: (resolve: any) =>
          Promise.resolve({
            data:
              table === 'communication_email_mailboxes'
                ? state.mailboxes.filter(row => !requested || requested.includes(row.address))
                : table === 'communication_email_mailbox_members' ? [{ user_id: 'owner' }] : null,
            error: null,
          }).then(resolve),
      };
      return query;
    },
  }),
}));
import { storeInboundCommunicationEmail } from '@/lib/email/communication-inbound';
import { GMAIL_COPY_MAILBOX } from '@/lib/email/resend-inbound';
const parsed = {
  from: 'Student <student@example.com>',
  to: 'admissions@elevateforhumanity.org',
  subject: 'Re: CDL status',
  text: 'My appointment is pending.',
  html: '',
  replyTo: '',
  eventId: 'gmail-copy-1',
  envelopeRecipients: ['admissions@elevateforhumanity.org'],
  attachments: [],
};
describe('interoffice mail is copied to the connected Gmail mailbox', () => {
  beforeEach(() => {
    route.mockClear();
    send.mockClear();
    send.mockResolvedValue({ success: true });
    state.messages = [];
    state.threads = [];
    state.notifications = [];
    state.attachments = [];
    state.mailboxes = [
      { id: 'admin', address: 'admissions@elevateforhumanity.org' },
      { id: 'holder', address: 'the.cdl.academy@elevateforhumanity.org' },
    ];
    route.mockResolvedValue({
      applicantEmail: 'student@example.com',
      addresses: ['admissions@elevateforhumanity.org', 'the.cdl.academy@elevateforhumanity.org'],
    });
  });
  it('sends exactly one Gmail copy naming every mailbox the delivery landed in', async () => {
    expect(await storeInboundCommunicationEmail(parsed)).toEqual({ stored: true, mailboxCount: 2 });
    expect(send).toHaveBeenCalledTimes(1);
    const options = send.mock.calls[0][0];
    expect(options.to).toBe(GMAIL_COPY_MAILBOX);
    expect(options.subject).toBe('Re: CDL status');
    expect(options.replyTo).toBe('student@example.com');
    expect(options.text).toContain('admissions@elevateforhumanity.org');
    expect(options.text).toContain('the.cdl.academy@elevateforhumanity.org');
    expect(options.text).toContain('My appointment is pending.');
  });
  it('does not copy internal platform copies to Gmail', async () => {
    await storeInboundCommunicationEmail(
      { ...parsed, eventId: 'gmail-copy-internal' },
      { applicantEmail: 'student@example.com', internalCopy: true },
    );
    expect(send).not.toHaveBeenCalled();
  });
  it('keeps storage successful when the Gmail copy send fails', async () => {
    send.mockResolvedValue({ success: false, error: 'provider down' });
    await expect(storeInboundCommunicationEmail({ ...parsed, eventId: 'gmail-copy-fail' })).resolves.toEqual({
      stored: true,
      mailboxCount: 2,
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('does not copy routing-review items to Gmail', async () => {
    route.mockResolvedValue(null);
    const result = await storeInboundCommunicationEmail({
      ...parsed,
      eventId: 'gmail-copy-review',
      to: 'unknown@elevateforhumanity.org',
      envelopeRecipients: ['unknown@elevateforhumanity.org'],
    });
    expect(result).toEqual({ stored: false, mailboxCount: 0, review: true });
    expect(send).not.toHaveBeenCalled();
  });
});
