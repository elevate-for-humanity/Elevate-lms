import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), mail: vi.fn(), insert: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.admin }));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: mocks.mail }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn() } }));

import { POST } from '@/apps/admin/app/api/cron/school-application-followup/route';

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CRON_SECRET', 'isolated-test-secret');
  mocks.mail.mockResolvedValue({ success: true });
  mocks.insert.mockResolvedValue({ error: null });
});
afterEach(() => { vi.unstubAllEnvs(); });

function request(auth = 'Bearer isolated-test-secret') {
  return new NextRequest('http://localhost/api/cron/school-application-followup', {
    method: 'POST', headers: { authorization: auth },
  });
}

it.each([30, 78, 102])('routes the %s-hour legacy follow-up to central admissions only', async (hours) => {
  const app = { id: 'fixture-id', first_name: 'Fixture', email: 'fixture@example.org',
    program_interest: 'barber-apprenticeship', created_at: new Date(Date.now() - hours * 3600000).toISOString() };
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(), lte: vi.fn().mockResolvedValue({ data: [app], error: null }) };
  const followups = { select: vi.fn().mockReturnThis(), in: vi.fn().mockResolvedValue({ data: [] }), insert: mocks.insert };
  mocks.admin.mockResolvedValue({ from: (table: string) => table === 'school_applications' ? query : followups });
  const result = await POST(request());
  expect(result.status).toBe(200);
  expect(mocks.mail).toHaveBeenCalledOnce();
  const mail = mocks.mail.mock.calls[0][0];
  expect(mail.to).toBe(app.email);
  expect(mail.replyTo).toBe('admissions@elevateforhumanity.org');
  expect(mail.html).toContain('admissions@elevateforhumanity.org');
  expect(mail.html).not.toMatch(/mesmerized|8325 Michigan Road/i);
  expect(mail.subject).toContain('Barber');
  expect(mocks.insert).toHaveBeenCalledOnce();
});

it('fails closed when the cron secret is not configured', async () => {
  vi.stubEnv('CRON_SECRET', '');
  expect((await POST(request('Bearer '))).status).toBe(401);
  expect(mocks.admin).not.toHaveBeenCalled();
  expect(mocks.mail).not.toHaveBeenCalled();
});
