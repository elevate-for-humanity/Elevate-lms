import { afterEach, expect, it, vi } from 'vitest';
import { GET as lmsVersion } from '@/apps/lms/app/api/version/route';
import { GET as marketingVersion } from '@/apps/marketing/app/api/version/route';
import { verifyHolderWriter } from '@/scripts/supabase/holder-mou-receipt-schema.mjs';

afterEach(() => vi.unstubAllEnvs());

for (const [service, version] of [['lms', lmsVersion], ['marketing', marketingVersion]] as const) {
  it(`exposes the deployed ${service} receipt writer through its actual version route`, async () => {
    const sha = 'a'.repeat(40);
    const revision = `elevate-${service}-migration-00123-test`;
    vi.stubEnv('GIT_SHA', sha);
    vi.stubEnv('K_SERVICE', `elevate-${service}-migration`);
    vi.stubEnv('K_REVISION', revision);
    const identity = await verifyHolderWriter('https://test.invalid', service, version, sha);
    expect(identity).toMatchObject({ service, commitSha: sha, revision });
    expect((await version()).headers.get('Cache-Control')).toMatch(/no-store/);
    vi.stubEnv('K_REVISION', '');
    await expect(verifyHolderWriter('https://test.invalid', service, version, sha)).rejects.toThrow('INCOMPATIBLE');
  });
}
