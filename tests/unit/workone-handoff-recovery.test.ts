// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { ensureWorkOneHandoffByReference } from '@/lib/workone/handoff';

const { admin, send } = vi.hoisted(() => ({ admin: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ getAdminClient: admin }));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: send }));

function fixture(email: string, survey: object | null) {
  const insert = vi.fn().mockReturnThis();
  const records = {
    applications: { id: 'test', email, program_slug: 'hvac-technician', funding_type: 'wioa', created_at: '2027-02-01T00:00:00.000Z' },
    programs: { title: 'HVAC', intraining_program_id: 'test' },
    workone_survey_responses: survey,
  };
  admin.mockResolvedValue({
    from(table: keyof typeof records) {
      return {
        select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
        maybeSingle: async () => ({ data: records[table] }),
        insert,
        single: async () => ({ data: { id: 'survey' } }),
      };
    },
  });
  return insert;
}

it('renders the real PDF and persists one survey for disposable QA without sending mail', async () => {
  const insert = fixture('snags-learner-test@qa.invalid', null);
  expect(await ensureWorkOneHandoffByReference('EFH-test')).toMatchObject({
    required: true, packetPrepared: true, sent: false,
  });
  expect(insert).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
});

it('keeps the original progress token while the first request is sending', async () => {
  const insert = fixture('test@example.invalid', {
    id: 'survey', updated_at: new Date().toISOString(), access_token_hash: 'claimed',
  });
  expect(await ensureWorkOneHandoffByReference('EFH-test')).toMatchObject({ inProgress: true });
  expect(insert).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('issues no packet, row, or token for a pre-January-2027 application (WorkOne scope)', async () => {
  const insert = vi.fn().mockReturnThis();
  admin.mockResolvedValue({
    from(table: string) {
      const records: Record<string, unknown> = {
        applications: { id: 'test', email: 'real@example.com', program_slug: 'hvac-technician', funding_type: 'wioa', created_at: '2026-12-15T00:00:00.000Z' },
        programs: { title: 'HVAC', intraining_program_id: 'test' },
        workone_survey_responses: null,
      };
      return {
        select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
        maybeSingle: async () => ({ data: records[table] }),
        insert,
        single: async () => ({ data: { id: 'survey' } }),
      };
    },
  });
  expect(await ensureWorkOneHandoffByReference('EFH-test')).toMatchObject({ required: false });
  expect(insert).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
