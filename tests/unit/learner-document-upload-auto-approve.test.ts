import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';

// Regression (2026-12-10): the learner requirement upload route awaited
// tesseract.js OCR before saving anything; the worker hangs in the
// production container, so every upload died as a plain-text 503 and no
// file or record ever landed. The route must save first and auto-approve
// per the owner rule (present + uploaded = approved, 2026-11-26), with no
// inline OCR on the path.

const inserted = vi.hoisted(() => ({ documents: [] as Record<string, unknown>[] }));

vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/audit-context', () => ({ setAuditContext: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'learner-1' } } }) },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: table === 'enrollment_requirements'
              ? { id: 'req-1', enrollment_id: 'enr-1', status: 'pending', requirement_type: 'government_id', title: 'Government-Issued Photo ID' }
              : null,
            error: null,
          }),
          is: () => ({
            or: () => ({
              maybeSingle: async () => ({
                data: { id: 'enr-1', program_slug: 'hvac-technician', programs: { slug: 'hvac-technician' } },
                error: null,
              }),
            }),
          }),
        }),
      }),
    }),
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({}) }) },
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        if (table === 'documents') inserted.documents.push(row);
        return {
          select: () => ({ maybeSingle: async () => ({ data: { id: 'doc-1' }, error: null }) }),
          then: undefined,
        };
      },
      update: () => ({
        eq: () => ({
          eq: () => ({
            not: () => ({
              select: () => ({ maybeSingle: async () => ({ data: { id: 'req-1' }, error: null }) }),
            }),
          }),
        }),
      }),
    }),
  }),
}));

import { POST } from '@/apps/lms/app/api/learner/documents/route';

describe('learner document upload', () => {
  it('saves and auto-approves a requirement document without inline OCR', async () => {
    const form = new FormData();
    form.set('requirement_id', 'req-1');
    form.set('file', new File(['jpeg-bytes'], 'id.jpg', { type: 'image/jpeg' }));
    const res = await POST({ formData: async () => form } as NextRequest);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ success: true, verification_status: 'approved' });
    expect(inserted.documents).toHaveLength(1);
    expect(inserted.documents[0]).toMatchObject({
      user_id: 'learner-1',
      enrollment_id: 'enr-1',
      requirement_id: 'req-1',
      document_type: 'government_id',
      status: 'approved',
      verification_status: 'approved',
      verified: true,
    });
  });

  it('route source carries no OCR dependency', () => {
    const source = readFileSync('apps/lms/app/api/learner/documents/route.ts', 'utf8');
    expect(source).not.toMatch(/tesseract|autoExtract/);
  });
});
