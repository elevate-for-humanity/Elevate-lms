// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  user: null as any, tables: {} as Record<string, any[]>, writes: [] as any[],
  upload: vi.fn(), remove: vi.fn(), admin: vi.fn(), insertError: false, scopeAbortOnce: false,
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
}) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: state.admin }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/logging/auditLog', () => ({ auditLog: vi.fn(), AuditAction: { DOCUMENT_UPLOADED: 'DOCUMENT_UPLOADED' }, AuditEntity: { DOCUMENT: 'document' } }));
vi.mock('@/lib/audit/api-audit', () => ({ writeApiAuditEvent: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/ai/runtime/supervision', () => ({ recordParisObservation: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

// Import the actual exported, audited handler and real document requirement rules.
import { POST } from '@/apps/lms/app/api/apprentice/documents/route';
const owner = '11111111-1111-4111-8111-111111111111';
const enrollmentId = '22222222-2222-4222-8222-222222222222';
const requirementId = '33333333-3333-4333-8333-333333333333';
const program = 'barber-apprenticeship';

function database() {
  return {
    storage: { from: (bucket: string) => {
      expect(bucket).toBe('documents'); return { upload: state.upload, remove: state.remove };
    } },
    from(table: string) {
      const filters: Array<(row: any) => boolean> = [];
      let inserted: any, mode = 'read', one = false, columns = '';
      const query: any = {
        select: (selected?: string) => { columns = selected || ''; return query; },
        eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query; },
        or: (expression: string) => {
          const predicates = expression.split(',').map(part => {
            const [key, operator, ...value] = part.split('.');
            if (operator !== 'eq') throw new Error('Unsupported test predicate');
            return (row: any) => row[key] === value.join('.');
          });
          filters.push(row => predicates.some(predicate => predicate(row))); return query;
        },
        contains: (key: string, value: Record<string, unknown>) => {
          filters.push(row => Object.entries(value).every(([field, expected]) => row[key]?.[field] === expected)); return query;
        },
        order: () => query, limit: () => query,
        maybeSingle: () => { one = true; return query; },
        single: () => { one = true; return query; },
        insert: (data: any) => { mode = 'insert'; inserted = data; return query; },
        then(resolve: any, reject: any) {
          if (mode === 'insert') {
            state.writes.push({ table, data: inserted });
            if (state.insertError) return Promise.resolve({ data: null, error: new Error('database unavailable') }).then(resolve, reject);
            const row = { id: '44444444-4444-4444-8444-444444444444', ...inserted };
            state.tables[table].push(row);
            return Promise.resolve({ data: row, error: null }).then(resolve, reject);
          }
          // The document-scope read is the program_enrollments read that
          // selects funding columns; simulate its fail-fast fetch aborting
          // once, as in the authenticated apprenticeship E2E upload 500.
          if (table === 'program_enrollments' && columns.includes('funding_source') && state.scopeAbortOnce) {
            state.scopeAbortOnce = false;
            return Promise.resolve({ data: null, error: { message: 'AbortError: This operation was aborted', code: '' } }).then(resolve, reject);
          }
          const rows = (state.tables[table] || []).filter(row => filters.every(predicate => predicate(row)));
          return Promise.resolve({ data: one ? rows[0] ?? null : rows, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}
function uploadRequest(slug = program, typeId = requirementId) {
  const form = new FormData();
  form.set('file', new File(['%PDF-1.7 synthetic training evidence'], 'government-id.pdf', { type: 'application/pdf' }));
  form.set('documentTypeId', typeId); form.set('programSlug', slug);
  return new NextRequest('http://localhost:3002/api/apprentice/documents', { method: 'POST', body: form });
}
beforeEach(() => {
  vi.clearAllMocks(); state.insertError = false; state.scopeAbortOnce = false; state.writes = [];
  state.user = { id: owner, email: 'upload-policy@qa.invalid' };
  state.tables = {
    program_enrollments: [{ id: enrollmentId, user_id: owner, student_id: owner, program_slug: program, status: 'active' }],
    apprentice_document_types: [{ id: requirementId, program_slug: program, document_type: 'government_id', name: 'Government ID', accepted_formats: ['pdf'], max_file_size_mb: 10 }],
    documents: [],
  };
  state.upload.mockResolvedValue({ error: null }); state.remove.mockResolvedValue({ error: null });
  state.admin.mockResolvedValue(database());
});

describe('apprentice upload automatic approval policy', () => {
  it('returns approved evidence immediately and preserves its canonical storage and enrollment metadata', async () => {
    const start = Date.now(); const response = await POST(uploadRequest());
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({ success: true, document: { status: 'approved', verification_status: 'approved', verified: true, user_id: owner } });
    const record = state.tables.documents[0];
    expect(Date.parse(record.verified_at)).toBeGreaterThanOrEqual(start);
    expect(Date.parse(record.verified_at)).toBeLessThanOrEqual(Date.now());
    expect(record.verification_notes).toMatch(/auto-approved on arrival/i);
    const [storedPath, file, options] = state.upload.mock.calls[0];
    expect(file.name).toBe('government-id.pdf'); expect(options.upsert).toBe(false);
    expect(storedPath).toMatch(new RegExp(`^${owner}/apprentice-documents/${program}/${enrollmentId}/government_id/[0-9]+_government-id[.]pdf$`));
    expect(record.storage_path).toBe(storedPath);
    expect(record.metadata).toEqual({ program_slug: program, enrollment_id: enrollmentId, storage_bucket: 'documents', storage_path: storedPath, document_type_id: requirementId });
    expect(state.remove).not.toHaveBeenCalled();
  });
  it('recovers when the document-scope read aborts once instead of returning 500', async () => {
    state.scopeAbortOnce = true;
    const response = await POST(uploadRequest());
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({ success: true, document: { status: 'approved', verification_status: 'approved' } });
    // The write itself is never replayed: one storage upload, one record.
    expect(state.upload).toHaveBeenCalledTimes(1);
    expect(state.tables.documents).toHaveLength(1);
    expect(state.remove).not.toHaveBeenCalled();
  });
  it('rejects unauthenticated uploads before requesting privileged database access', async () => {
    state.user = null; expect((await POST(uploadRequest())).status).toBe(401);
    expect(state.admin).not.toHaveBeenCalled(); expect(state.upload).not.toHaveBeenCalled(); expect(state.writes).toEqual([]);
  });
  it.each(['different-owner', 'different-program'])('denies %s enrollment without storing evidence', async mismatch => {
    if (mismatch === 'different-owner') Object.assign(state.tables.program_enrollments[0], { user_id: 'other-user', student_id: 'other-user' });
    else state.tables.program_enrollments[0].program_slug = 'cosmetology-apprenticeship';
    expect((await POST(uploadRequest())).status).toBe(403);
    expect(state.upload).not.toHaveBeenCalled(); expect(state.writes).toEqual([]);
  });
  it('rejects a requirement belonging to another program', async () => {
    state.tables.apprentice_document_types[0].program_slug = 'cosmetology-apprenticeship';
    expect((await POST(uploadRequest())).status).toBe(400);
    expect(state.upload).not.toHaveBeenCalled(); expect(state.writes).toEqual([]);
  });
  it('does not replace or delete approved evidence attached to another enrollment', async () => {
    const unrelated = { id: 'other-enrollment-document', user_id: owner, document_type: 'government_id', status: 'approved', verification_status: 'approved', metadata: { program_slug: program, enrollment_id: 'other-enrollment' } };
    state.tables.documents.push(unrelated);
    expect((await POST(uploadRequest())).status).toBe(200);
    expect(state.tables.documents).toHaveLength(2);
    expect(state.tables.documents[0]).toEqual(unrelated);
    expect(state.remove).not.toHaveBeenCalled();
  });
  it('keeps approved evidence immutable instead of replacing it', async () => {
    state.tables.documents.push({ id: 'existing', user_id: owner, document_type: 'government_id', status: 'approved', verification_status: 'approved', metadata: { program_slug: program, enrollment_id: enrollmentId } });
    expect((await POST(uploadRequest())).status).toBe(409);
    expect(state.upload).not.toHaveBeenCalled(); expect(state.remove).not.toHaveBeenCalled(); expect(state.writes).toEqual([]);
  });
  it('rolls back only the new storage object when evidence persistence fails', async () => {
    state.insertError = true; expect((await POST(uploadRequest())).status).toBe(500);
    expect(state.tables.documents).toEqual([]);
    expect(state.remove).toHaveBeenCalledExactlyOnceWith([state.upload.mock.calls[0][0]]);
  });
});
