import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isQaE2EIdentity } from '@/lib/qa/is-qa-e2e-identity';

describe('production QA notification boundary', () => {
  it('blocks even staff-directed email during isolated application acceptance', async () => {
    vi.stubEnv('QA_APPLICATION_SNAGS_ACCEPTANCE', '1');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://isdgjcdabhxxozarmxta.supabase.co/');
    try {
      const { sendEmail } = await import('@/lib/email/sendgrid');
      await expect(sendEmail({ to: 'staff@example.invalid', subject: 'Clock', html: 'QA' }))
        .resolves.toEqual({ success: false, error: 'Isolated application acceptance email suppressed' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('recognizes only the reserved disposable QA email domain', () => {
    expect(isQaE2EIdentity('qa-e2e-123-host@qa.invalid')).toBe(true);
    expect(isQaE2EIdentity('PERSON@QA.INVALID')).toBe(true);
    expect(isQaE2EIdentity('qa-e2e@example.com')).toBe(false);
    expect(isQaE2EIdentity('owner@elevateforhumanity.org')).toBe(false);
  });

  it('guards the apprentice document upload staff notification', () => {
    const documents = readFileSync(
      resolve(process.cwd(), 'apps/lms/app/api/apprentice/documents/route.ts'),
      'utf8',
    );
    expect(documents).toContain('isQaE2EIdentity(user.email)');
  });
});
