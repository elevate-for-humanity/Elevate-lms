import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  copy: vi.fn(),
  send: vi.fn(),
  route: vi.fn(),
  mailboxes: [] as { id: string; address: string }[],
}));

vi.mock('@/lib/email/communication-inbound', () => ({
  storeInboundCommunicationEmail: mocks.copy,
}));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: mocks.send }));
vi.mock('@/lib/email/interoffice-outbox', () => ({
  processInterofficeOutbox: vi.fn(),
}));
vi.mock('@/lib/email/program-conversation-routing', async (original) => ({
  ...(await original<any>()),
  programConversationRoute: mocks.route,
}));
vi.mock('@/lib/email/assigned-student-directory', () => ({
  assignedStudentDirectory: async () => [],
  assignedInstructorDirectory: async () => [],
}));
vi.mock('@/lib/admin/portal-preview', () => ({
  resolvePortalPreviewSubject: async () => ({ previewing: false }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: 'sender-user',
            email: 'elizabeth.greene-2@elevateforhumanity.org',
          },
        },
        error: null,
      }),
    },
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      const state: {
        eqFilters: Record<string, unknown>;
        inFilters: Record<string, unknown[]>;
        insertRow: any;
      } = { eqFilters: {}, inFilters: {}, insertRow: null };
      const query: any = {
        select: () => query,
        eq: (key: string, value: unknown) => {
          state.eqFilters[key] = value;
          return query;
        },
        in: (key: string, values: unknown[]) => {
          state.inFilters[key] = values;
          return query;
        },
        order: () => query,
        limit: () => query,
        lte: () => query,
        update: () => query,
        insert: (row: any) => {
          state.insertRow = row;
          return query;
        },
        upsert: () => query,
        delete: () => query,
        maybeSingle: async () => ({
          data:
            table === 'profiles'
              ? {
                  full_name: 'Elizabeth Greene',
                  role: 'admin',
                  email: 'elizabeth.greene-2@elevateforhumanity.org',
                }
              : null,
          error: null,
        }),
        single: async () => ({
          data:
            table === 'communication_email_threads'
              ? {
                  id: 'thread-1',
                  subject: state.insertRow?.subject ?? 'Subject',
                  message_count: 0,
                }
              : { id: 'record-1' },
          error: null,
        }),
        then: (resolve: any) =>
          Promise.resolve(
            table === 'communication_email_mailbox_members'
              ? {
                  data: [
                    {
                      access_level: 'owner',
                      mailbox: {
                        id: 'sender-box',
                        address: 'elizabeth.greene-2@elevateforhumanity.org',
                        display_name: 'Elizabeth Greene',
                        mailbox_kind: 'individual',
                        active: true,
                      },
                    },
                  ],
                  error: null,
                }
              : table === 'communication_email_mailboxes'
                ? {
                    data: mocks.mailboxes.filter(
                      (mailbox) =>
                        !state.inFilters.address ||
                        (state.inFilters.address as unknown[]).includes(mailbox.address),
                    ),
                    error: null,
                  }
                : { data: table === 'program_holders' ? [] : null, error: null },
          ).then(resolve),
      };
      return query;
    },
  }),
}));

import { handleCommunicationEmailPost } from '@/lib/email/communication-email-api';

function postRequest(to: string) {
  const form = new FormData();
  form.set('mailboxId', 'sender-box');
  form.set('to', to);
  form.set('subject', 'Gary outreach packet and Dec 7 meeting brief');
  form.set('body', 'Hi Tempestt and Matthew — Attached are two documents for our Gary work.');
  return new Request('https://app.elevateforhumanity.org/api/communications/email', {
    method: 'POST',
    body: form,
  });
}

describe('interoffice send delivers copies to addressed Elevate mailboxes', () => {
  beforeEach(() => {
    mocks.copy.mockClear();
    mocks.send.mockClear();
    mocks.route.mockClear();
    mocks.route.mockResolvedValue(null);
    mocks.send.mockResolvedValue({ success: true, data: { messageId: 'sg-1' } });
    mocks.copy.mockImplementation(async (parsed: any) => ({
      stored: true,
      mailboxCount: parsed.envelopeRecipients.length,
    }));
    mocks.mailboxes = [
      { id: 'tempestt-box', address: 'kbe.global.workforce@elevateforhumanity.org' },
      { id: 'matthew-box', address: 'kbe.global@elevateforhumanity.org' },
      { id: 'admissions-box', address: 'admissions@elevateforhumanity.org' },
    ];
  });

  it('stores an interoffice copy in each addressed staff mailbox', async () => {
    const response = await handleCommunicationEmailPost(
      postRequest(
        'kbe.global.workforce@elevateforhumanity.org, kbe.global@elevateforhumanity.org',
      ),
    );
    const payload = await response.json();
    expect(payload).toMatchObject({ ok: true, threadId: 'thread-1' });
    expect(payload.warning).toBeUndefined();
    expect(mocks.copy).toHaveBeenCalledTimes(1);
    expect(mocks.copy.mock.calls[0][0]).toMatchObject({
      envelopeRecipients: [
        'kbe.global.workforce@elevateforhumanity.org',
        'kbe.global@elevateforhumanity.org',
      ],
      eventId: expect.stringMatching(/^interoffice-outbound:/),
      subject: 'Gary outreach packet and Dec 7 meeting brief',
    });
    expect(mocks.copy.mock.calls[0][1]).toEqual({ internalCopy: true });
  });

  it('does not store a copy when no recipient has an Elevate mailbox', async () => {
    const response = await handleCommunicationEmailPost(postRequest('someone@gmail.com'));
    const payload = await response.json();
    expect(payload).toMatchObject({ ok: true, threadId: 'thread-1' });
    expect(mocks.copy).not.toHaveBeenCalled();
  });

  it('keeps the applicant-conversation route when one applies', async () => {
    mocks.route.mockResolvedValue({
      addresses: ['admissions@elevateforhumanity.org', 'holder@elevateforhumanity.org'],
      applicantEmail: 'applicant@example.org',
      replyTo: 'admissions@elevateforhumanity.org',
    });
    const response = await handleCommunicationEmailPost(postRequest('applicant@example.org'));
    const payload = await response.json();
    expect(payload).toMatchObject({ ok: true, threadId: 'thread-1' });
    expect(mocks.copy).toHaveBeenCalledTimes(1);
    expect(mocks.copy.mock.calls[0][0]).toMatchObject({
      envelopeRecipients: ['admissions@elevateforhumanity.org', 'holder@elevateforhumanity.org'],
    });
    expect(mocks.copy.mock.calls[0][1]).toEqual({
      applicantEmail: 'applicant@example.org',
      internalCopy: true,
    });
  });
});
