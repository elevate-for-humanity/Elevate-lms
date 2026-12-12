// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ importJobs: vi.fn(), runtimeOptions: [] as any[] }));

vi.mock('@/lib/api/withRuntime', () => ({
  withRuntime: (options: any, handler: any) => {
    state.runtimeOptions.push(options);
    return handler;
  },
}));
vi.mock('@/lib/industry/job-feed-import', () => ({ importGovernmentJobs: state.importJobs }));

import { NextRequest } from 'next/server';
import { GET } from '../../apps/admin/app/api/cron/job-feed-import/route';

const req = () => new NextRequest('https://admin.elevateforhumanity.org/api/cron/job-feed-import');

beforeEach(() => {
  vi.clearAllMocks();
  state.importJobs.mockResolvedValue({
    imported: { usaJobs: 2, careerOneStop: 3, total: 5 },
    errors: { usaJobs: null, careerOneStop: null },
  });
});

describe('cron job-feed-import route', () => {
  it('is registered as a bearer cron (CRON_SECRET auth + cron_job_runs recording)', () => {
    expect(state.runtimeOptions).toContainEqual({ cron: 'bearer' });
  });

  it('imports every program trade for Indiana and aggregates the totals', async () => {
    const response = await GET(req());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.location).toBe('Indiana');
    expect(state.importJobs).toHaveBeenCalledTimes(8);
    for (const keyword of [
      'barber',
      'cosmetologist',
      'HVAC technician',
      'nursing assistant',
      'bookkeeper',
      'medical assistant',
      'phlebotomist',
      'truck driver',
    ]) {
      expect(state.importJobs).toHaveBeenCalledWith({ keyword, location: 'Indiana', limit: 25 });
    }
    expect(body.imported).toEqual({ usaJobs: 16, careerOneStop: 24, total: 40 });
    expect(body.perKeyword).toHaveLength(8);
    expect(body.errors).toEqual({});
  });

  it('records per-source errors without failing the run', async () => {
    state.importJobs.mockResolvedValue({
      imported: { usaJobs: 0, careerOneStop: 1, total: 1 },
      errors: { usaJobs: 'Error: USAJobs returned HTTP 500', careerOneStop: null },
    });
    const body = await (await GET(req())).json();
    expect(body.success).toBe(true);
    expect(body.errors['barber:usaJobs']).toContain('USAJobs returned HTTP 500');
    expect(body.imported.total).toBe(8);
  });

  it('reports an outage (503, success:false) when every trade errors and nothing imports', async () => {
    state.importJobs.mockResolvedValue({
      imported: { usaJobs: 0, careerOneStop: 0, total: 0 },
      errors: { usaJobs: 'Error: USAJobs returned HTTP 500', careerOneStop: 'Error: CareerOneStop returned HTTP 503' },
    });
    const response = await GET(req());
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.success).toBe(false);
    expect(body.imported.total).toBe(0);
  });

  it('stays a success when sources are healthy but no jobs match', async () => {
    state.importJobs.mockResolvedValue({
      imported: { usaJobs: 0, careerOneStop: 0, total: 0 },
      errors: { usaJobs: null, careerOneStop: null },
    });
    const response = await GET(req());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.imported.total).toBe(0);
  });

  it('keeps importing other trades when one keyword upsert throws', async () => {
    state.importJobs
      .mockRejectedValueOnce(new Error('upsert denied'))
      .mockResolvedValue({
        imported: { usaJobs: 1, careerOneStop: 1, total: 2 },
        errors: { usaJobs: null, careerOneStop: null },
      });
    const body = await (await GET(req())).json();
    expect(body.success).toBe(true);
    expect(body.errors.barber).toBe('upsert denied');
    expect(body.perKeyword[0]).toEqual({ keyword: 'barber', usaJobs: 0, careerOneStop: 0, total: 0 });
    expect(body.imported.total).toBe(14);
    expect(state.importJobs).toHaveBeenCalledTimes(8);
  });
});
