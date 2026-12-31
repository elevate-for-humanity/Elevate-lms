import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSecret = vi.hoisted(() => vi.fn());
vi.mock('@/lib/secrets', () => ({ getSecret }));
import { getIndeedEmployerConfig, INDEED_EMPLOYER_EMAIL_KEY } from '@/lib/jobs/indeed-config';

describe('Indeed employer configuration resolution', () => {
  beforeEach(() => { getSecret.mockReset(); });

  it('reports ready with the configured employer account email', async () => {
    getSecret.mockImplementation(async (key: string) =>
      key === INDEED_EMPLOYER_EMAIL_KEY ? 'Elevateforhumanity@www.elevateforhumanity.org' : undefined);
    const config = await getIndeedEmployerConfig();
    expect(config.ready).toBe(true);
    expect(config.employerEmail).toEqual({
      key: INDEED_EMPLOYER_EMAIL_KEY,
      value: 'Elevateforhumanity@www.elevateforhumanity.org',
    });
  });

  it('trims surrounding whitespace from the saved email', async () => {
    getSecret.mockResolvedValue('  Elevateforhumanity@www.elevateforhumanity.org  ');
    const config = await getIndeedEmployerConfig();
    expect(config.ready).toBe(true);
    expect(config.employerEmail.value).toBe('Elevateforhumanity@www.elevateforhumanity.org');
  });

  it('reports not ready without inventing an account', async () => {
    getSecret.mockResolvedValue(undefined);
    const config = await getIndeedEmployerConfig();
    expect(config.ready).toBe(false);
    expect(config.employerEmail).toEqual({ key: null, value: '' });
  });
});
