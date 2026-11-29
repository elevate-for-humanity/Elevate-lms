// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { assertIsolatedDocumentTarget, requireQaApprentice, removeQaApprenticeDocument, SYNTHETIC_APPRENTICE_DOCUMENT } from '../e2e/helpers/apprentice-synthetic-documents';
const target = { appUrl: 'http://localhost:3002', databaseUrl: 'https://isdgjcdabhxxozarmxta.supabase.co', email: 'qa-e2e-123-2-apprentice@qa.invalid', runId: '123-2' };
const identity = { id: 'owner', email: target.email, app_metadata: { qa_e2e: true, role: 'apprentice', qa_run_id: target.runId } };
function harness() {
  let document: any = { id: 'synthetic', user_id: 'owner', file_name: SYNTHETIC_APPRENTICE_DOCUMENT,
    storage_path: `owner/apprentice-documents/123_${SYNTHETIC_APPRENTICE_DOCUMENT}`,
    metadata: { storage_bucket: 'documents', program_slug: 'barber-apprenticeship', enrollment_id: 'enrollment' } };
  const writes: string[] = [];
  const user = structuredClone(identity);
  const db: any = { auth: { admin: { getUserById: vi.fn(async () => ({ data: { user }, error: null })) } },
    storage: { from: () => ({ remove: vi.fn(async () => { writes.push('storage'); return { error: null }; }) }) },
    from(table: string) {
      let mode = 'select'; const filters: Array<(row: any) => boolean> = [];
      const query: any = { select: () => query, delete: () => { mode = 'delete'; return query; },
        eq: (key: string, value: any) => { filters.push(row => row[key] === value); return query; },
        contains: (key: string, value: any) => { filters.push(row => Object.entries(value).every(([k,v]) => row[key]?.[k] === v)); return query; },
        maybeSingle: () => query,
        then(resolve: any) {
          if (table === 'profiles') return Promise.resolve({ data: { id: user.id }, error: null }).then(resolve);
          const match = document && filters.every(filter => filter(document));
          if (mode === 'delete' && match) { writes.push('document'); document = null; }
          return Promise.resolve({ data: mode === 'select' && match ? document : null, error: null }).then(resolve);
        } };
      return query;
    } };
  return { db, user, writes, get document() { return document; } };
}
describe('synthetic apprentice document boundary', () => {
  it('admits only exact-run isolated local QA targets', () => {
    expect(() => assertIsolatedDocumentTarget(target)).not.toThrow();
    for (const patch of [
      { appUrl: 'https://app.elevateforhumanity.org' },
      { databaseUrl: 'https://cuxzzpsyufcewtmicszk.supabase.co' },
      { email: 'student@example.com' }, { runId: '' },
    ]) expect(() => assertIsolatedDocumentTarget({ ...target, ...patch })).toThrow('isolated QA identity');
  });
  it('requires server-controlled Auth ownership before any synthetic upload', async () => {
    const f = harness(); expect(await requireQaApprentice(f.db, target.email, target.runId)).toBe('owner');
    f.user.app_metadata.qa_run_id = 'other-run';
    await expect(requireQaApprentice(f.db, target.email, target.runId)).rejects.toThrow('this QA run');
    expect(f.writes).toEqual([]);
  });
  it('removes and verifies only the exact synthetic owner and enrollment record', async () => {
    const f = harness(); await removeQaApprenticeDocument(f.db, { documentId: 'synthetic', userId: 'owner', enrollmentId: 'enrollment' });
    expect(f.writes).toEqual(['storage', 'document']); expect(f.document).toBeNull();
    await removeQaApprenticeDocument(f.db, { documentId: 'synthetic', userId: 'owner', enrollmentId: 'enrollment' });
    expect(f.writes).toEqual(['storage', 'document']);
  });
  it.each(['owner', 'enrollment', 'filename'])('preserves a mismatched %s document', async kind => {
    const f = harness();
    if (kind === 'owner') f.document.user_id = 'real-user';
    if (kind === 'enrollment') f.document.metadata.enrollment_id = 'real-enrollment';
    if (kind === 'filename') f.document.file_name = 'real-id.png';
    await removeQaApprenticeDocument(f.db, { documentId: 'synthetic', userId: 'owner', enrollmentId: 'enrollment' });
    expect(f.writes).toEqual([]); expect(f.document).not.toBeNull();
  });
  it('refuses out-of-folder storage before issuing any deletion', async () => {
    const f = harness(); f.document.storage_path = `real-user/apprentice-documents/123_${SYNTHETIC_APPRENTICE_DOCUMENT}`;
    await expect(removeQaApprenticeDocument(f.db, { documentId: 'synthetic', userId: 'owner', enrollmentId: 'enrollment' })).rejects.toThrow('outside the QA owner folder');
    expect(f.writes).toEqual([]);
  });
});
