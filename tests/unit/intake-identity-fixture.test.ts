import { afterEach, expect, it, vi } from 'vitest';
import type { Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { createIntakeIdentityFixture } from '../e2e/helpers/intake-identity-fixture';

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }));
const qa = 'https://isdgjcdabhxxozarmxta.supabase.co';
const app = 'http://localhost:3000';

function context(url: string, configUrl = app + '/api/public/supabase-config', status = 200) {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', qa);
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'local-test');
  vi.stubEnv('QA_PORTAL_E2E_RUN_ID', '123-1-2');
  const get = vi.fn().mockResolvedValue({
    ok: () => status === 200, url: () => configUrl, json: async () => ({ url }),
  });
  return { url: () => app, request: { get }, on: vi.fn(), off: vi.fn() };
}

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

it.each([
  ['https://example.com', undefined, 200],
  [qa, 'http://localhost:3001/api/public/supabase-config', 200],
  [qa, undefined, 302],
])('refuses a mismatched server target or redirect before connecting to storage', async (url, config, status) => {
  const page = context(String(url), typeof config === 'string' ? config : undefined, Number(status));
  await expect(createIntakeIdentityFixture(page as unknown as Page)).rejects.toThrow('did not identify');
  expect(page.request.get).toHaveBeenCalledWith(app + '/api/public/supabase-config', expect.objectContaining({ maxRedirects: 0 }));
  expect(createClient).not.toHaveBeenCalled();
});

it('recovers a partial upload by listing the exact run folder before any document receipt exists', async () => {
  const page = context(qa);
  const filename = 'front-1796680000000-11111111-1111-4111-8111-111111111111-front.png';
  const list = vi.fn().mockResolvedValueOnce({data: [], error: null})
    .mockResolvedValueOnce({data: [{name: filename}], error: null})
    .mockResolvedValue({data: [], error: null});
  const remove = vi.fn().mockResolvedValue({error: null});
  const result = { data: [], error: null };
  const query = {
    select: () => query, eq: () => query, contains: () => query,
    then: (resolve: (value: typeof result) => void) => Promise.resolve(result).then(resolve),
  };
  vi.mocked(createClient).mockReturnValue({
    from: () => query, storage: {from: () => ({list, remove})},
  } as unknown as ReturnType<typeof createClient>);
  const fixture = await createIntakeIdentityFixture(page as unknown as Page);
  await fixture.cleanup();
  const folder = list.mock.calls[0][0];
  expect(folder).toMatch(/^pending-applications\/[a-f0-9]{24}\/identity$/);
  expect(remove).toHaveBeenCalledWith([folder + '/' + filename]);
  expect(list).toHaveBeenCalledTimes(4);
});
