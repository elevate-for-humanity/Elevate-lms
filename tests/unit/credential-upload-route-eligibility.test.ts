import { beforeEach, describe, expect, it, vi } from 'vitest';

const LEARNER = '11111111-1111-4111-8111-111111111111';
const HVAC_PROGRAM = '4226f7f6-fbc1-44b5-83e8-b12ea149e4c7';
const OTHER_PROGRAM = 'bd503ebf-d8e1-4c79-9efe-a72c001589b4';

const mock = vi.hoisted(() => ({
  eligible: [] as Array<{ id: string; label: string }>,
  eligibilityError: null as string | null,
  resolverUserIds: [] as string[],
  storageUpload: vi.fn(async () => ({ error: null })),
  insert: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: LEARNER } } }) },
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    storage: { from: () => ({ upload: mock.storageUpload, remove: vi.fn(async () => ({})) }) },
    from: () => ({
      insert: (row: unknown) => {
        mock.insert(row);
        return {
          select: () => ({
            single: async () => ({
              data: { id: 'upload-1', upload_type: 'exam_result', verification_status: 'approved', created_at: '2026-12-09T00:00:00Z' },
              error: null,
            }),
          }),
        };
      },
    }),
  }),
}));

vi.mock('@/lib/credentials/eligible-programs', () => ({
  getCredentialUploadPrograms: async (_db: unknown, userId: string) => {
    mock.resolverUserIds.push(userId);
    return { programs: mock.eligible, error: mock.eligibilityError };
  },
}));

vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));

vi.mock('@/lib/uploads/document-validation', () => ({
  validateDocument: async () => ({ extension: 'pdf', error: null }),
}));

import { POST } from '@/apps/lms/app/api/learner/credentials/route';

function uploadRequest(programId: string) {
  const form = new FormData();
  form.set('program_id', programId);
  form.set('upload_type', 'exam_result');
  form.set('file', new File(['%PDF-1.4 fake'], 'epa-608.pdf', { type: 'application/pdf' }));
  // Stub the request rather than building a real multipart Request: the
  // jsdom File/FormData globals are not accepted by undici's Request
  // constructor, while the route only ever calls request.formData().
  return { formData: async () => form } as any;
}

beforeEach(() => {
  mock.eligible = [];
  mock.eligibilityError = null;
  mock.resolverUserIds = [];
  mock.storageUpload.mockClear();
  mock.insert.mockClear();
});

describe('learner credential upload route eligibility wiring', () => {
  it('accepts an upload for a program the shared resolver calls eligible (course-only path included)', async () => {
    mock.eligible = [{ id: HVAC_PROGRAM, label: 'HVAC Technician' }];
    const response = await POST(uploadRequest(HVAC_PROGRAM));
    expect(response.status).toBe(201);
    expect(mock.storageUpload).toHaveBeenCalledTimes(1);
    const [path] = mock.storageUpload.mock.calls[0] as unknown as [string];
    expect(path.startsWith(`${LEARNER}/${HVAC_PROGRAM}/exam_result/`)).toBe(true);
    expect(mock.insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: LEARNER, program_id: HVAC_PROGRAM }));
    // Eligibility is resolved for the SESSION user, never for request input.
    expect(mock.resolverUserIds).toEqual([LEARNER]);
  });

  it('accepts an upper-case program id, as the old database uuid comparison did', async () => {
    mock.eligible = [{ id: HVAC_PROGRAM, label: 'HVAC Technician' }];
    const response = await POST(uploadRequest(HVAC_PROGRAM.toUpperCase()));
    expect(response.status).toBe(201);
    expect(mock.insert).toHaveBeenCalledWith(expect.objectContaining({ program_id: HVAC_PROGRAM }));
  });

  it('rejects a program the resolver does not list, storing nothing', async () => {
    mock.eligible = [{ id: HVAC_PROGRAM, label: 'HVAC Technician' }];
    const response = await POST(uploadRequest(OTHER_PROGRAM));
    expect(response.status).toBe(403);
    expect(mock.storageUpload).not.toHaveBeenCalled();
    expect(mock.insert).not.toHaveBeenCalled();
  });

  it('accepts a verified program while another eligibility lookup is unavailable', async () => {
    mock.eligible = [{ id: HVAC_PROGRAM, label: 'HVAC Technician' }];
    mock.eligibilityError = 'course lookup unavailable';
    expect((await POST(uploadRequest(HVAC_PROGRAM))).status).toBe(201);
  });

  it('fails closed with 503 when eligibility cannot be verified', async () => {
    mock.eligibilityError = 'database unavailable';
    const response = await POST(uploadRequest(HVAC_PROGRAM));
    expect(response.status).toBe(503);
    expect(mock.storageUpload).not.toHaveBeenCalled();
  });
});
