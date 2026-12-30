// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  usaJobs: vi.fn(),
  getSecrets: vi.fn(),
  upsert: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/lib/industry/usajobs', () => ({ fetchUsaJobs: state.usaJobs }));
vi.mock('@/lib/secrets', () => ({
  getSecrets: state.getSecrets,
  hydrateProcessEnv: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({ from: state.from }),
}));

import { fetchCareerOneStopJobs, importGovernmentJobs } from '@/lib/industry/job-feed-import';

const usaRow = {
  source: 'USAJobs.gov',
  external_id: 'usa-1',
  title: 'Barber',
  organization: 'Department of Veterans Affairs',
  location: 'Indianapolis, Indiana',
  salary_range: null,
  job_type: null,
  remote_type: null,
  description: null,
  application_url: 'https://www.usajobs.gov/job/usa-1',
  posted_at: null,
  closes_at: null,
  raw_payload: {},
  imported_at: '2026-12-09T00:00:00.000Z',
  promoted_to_job_postings: false,
};

const cosPayload = {
  Jobs: [
    {
      JvId: 'cos-1',
      JobTitle: 'Hair Stylist',
      Company: 'Great Clips',
      Location: 'Indianapolis, IN',
      DescriptionSnippet: 'Cut hair.',
      URL: 'https://www.careeronestop.org/job/cos-1',
      AcquisitionDate: '2026-12-08',
    },
    { JvId: '', JobTitle: 'Missing id is dropped' },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  state.usaJobs.mockResolvedValue([usaRow]);
  state.getSecrets.mockResolvedValue({
    CAREERONESTOP_USER_ID: 'cos-user',
    CAREERONESTOP_API_KEY: 'cos-token',
  });
  state.upsert.mockResolvedValue({ error: null });
  state.from.mockReturnValue({ upsert: state.upsert });
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, json: async () => cosPayload }),
  );
});

describe('fetchCareerOneStopJobs', () => {
  it('maps CareerOneStop jobs and drops rows without an id or title', async () => {
    const rows = await fetchCareerOneStopJobs('barber', 'Indiana', 25);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: 'CareerOneStop',
      external_id: 'cos-1',
      title: 'Hair Stylist',
      organization: 'Great Clips',
      application_url: 'https://www.careeronestop.org/job/cos-1',
      closes_at: null,
      promoted_to_job_postings: false,
    });
  });

  it('calls the CareerOneStop jobsearch URL with the stored credentials', async () => {
    await fetchCareerOneStopJobs('barber', 'Indiana', 25);
    const [url, init] = (fetch as any).mock.calls[0];
    expect(url).toBe(
      'https://api.careeronestop.org/v2/jobsearch/cos-user/barber/Indiana/50/0/0/0/25/30',
    );
    expect(init.headers.Authorization).toBe('Bearer cos-token');
  });

  it('throws when CareerOneStop is not configured instead of empty success', async () => {
    state.getSecrets.mockResolvedValue({});
    await expect(fetchCareerOneStopJobs('barber', 'Indiana', 25)).rejects.toThrow(
      'CareerOneStop credentials are not configured',
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('prefers the stored TOKEN and falls through to the API_KEY on an auth rejection', async () => {
    state.getSecrets.mockResolvedValue({
      CAREERONESTOP_USER_ID: 'cos-user',
      CAREERONESTOP_TOKEN: 'stored-token',
      CAREERONESTOP_API_KEY: 'stored-key',
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, json: async () => cosPayload });
    vi.stubGlobal('fetch', fetchMock);
    const rows = await fetchCareerOneStopJobs('barber', 'Indiana', 25);
    expect(rows).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer stored-token');
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer stored-key');
  });

  it('throws on a non-OK CareerOneStop response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({}) }),
    );
    await expect(fetchCareerOneStopJobs('barber', 'Indiana', 25)).rejects.toThrow(
      'CareerOneStop returned HTTP 503',
    );
  });
});

describe('importGovernmentJobs', () => {
  it('imports both sources and upserts on source+external_id', async () => {
    const result = await importGovernmentJobs({ keyword: 'barber', location: 'Indiana', limit: 25 });
    expect(result.imported).toEqual({ usaJobs: 1, careerOneStop: 1, total: 2 });
    expect(result.errors).toEqual({ usaJobs: null, careerOneStop: null });
    expect(state.from).toHaveBeenCalledWith('government_job_feed');
    const [rows, options] = state.upsert.mock.calls[0];
    expect(rows).toHaveLength(2);
    expect(options).toEqual({ onConflict: 'source,external_id' });
  });

  it('still imports CareerOneStop when USAJobs fails', async () => {
    state.usaJobs.mockRejectedValue(new Error('USAJobs returned HTTP 500'));
    const result = await importGovernmentJobs({ keyword: 'barber', location: 'Indiana', limit: 25 });
    expect(result.imported).toEqual({ usaJobs: 0, careerOneStop: 1, total: 1 });
    expect(result.errors.usaJobs).toContain('USAJobs returned HTTP 500');
    expect(result.errors.careerOneStop).toBeNull();
    expect(state.upsert).toHaveBeenCalledTimes(1);
  });

  it('skips the upsert when both sources return nothing', async () => {
    state.usaJobs.mockResolvedValue([]);
    state.getSecrets.mockResolvedValue({});
    const result = await importGovernmentJobs({ keyword: 'barber', location: 'Indiana', limit: 25 });
    expect(result.imported.total).toBe(0);
    expect(state.upsert).not.toHaveBeenCalled();
  });

  it('throws when the upsert itself fails', async () => {
    state.upsert.mockResolvedValue({ error: { message: 'upsert denied' } });
    await expect(
      importGovernmentJobs({ keyword: 'barber', location: 'Indiana', limit: 25 }),
    ).rejects.toThrow('upsert denied');
  });
});
