import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ review: 'clear', calls: [] as string[] }));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      m.calls.push(table);
      const q: any = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({
          data:
            table === 'epa_native_attempts'
              ? {
                  session_id: 'synthetic',
                  issuer_name: 'Original Approved Program',
                  approval_date: '2000-01-01',
                  certificate_issued_at: '2000-01-02T12:00:00Z',
                }
              : { result: 'pass', status: 'completed', review_status: m.review },
        }),
      };
      return q;
    },
  }),
}));
import { nativeCertificate } from '@/lib/testing/native-certificate';
describe('historical credential verification', () => {
  beforeEach(() => {
    m.review = 'clear';
    m.calls = [];
  });
  it('uses the immutable issuer and approval date without depending on later program status', async () => {
    expect(await nativeCertificate('EFH-608-' + 'A'.repeat(32))).toMatchObject({
      issuer: 'Original Approved Program',
      approvalDate: '2000-01-01',
    });
    expect(m.calls).not.toContain('epa_certification_authority');
  });
  it('still blocks credentials from invalidated examinations', async () => {
    m.review = 'invalidated';
    expect(await nativeCertificate('EFH-608-' + 'A'.repeat(32))).toBeNull();
  });
});
