// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  getApprovedInstructorCurriculumAgreement,
  resolveApprovedInstructorCurriculumAgreement,
} from '@/lib/legal/instructorCurriculumAgreementPublication';

const text = 'Synthetic fixture: an approved instructor document.';
const hash = createHash('sha256').update(text, 'utf8').digest('hex');
const approved = { version: '2.0', hash, text, approvedAt: '2026-12-03T12:00:00Z', approvalReference: 'test-approval-only' };
const row = { version: '2.0', current_version: '2.0', document_hash: hash };
const draft = {
  version: '1.0',
  current_version: '1.0',
  document_hash: '46afcab2d33b33cb81804815176d064c898c1c060012f8c016ec1fbbf5742889',
};

describe('instructor agreement approval', () => {
  it('rejects the known v1 draft even if a manifest entry is mistakenly added', () => {
    expect(resolveApprovedInstructorCurriculumAgreement(draft, [{ ...approved, version: draft.version, hash: draft.document_hash }])).toBeNull();
  });
  it('requires the unique approved release, positive current version match and exact text hash', () => {
    expect(resolveApprovedInstructorCurriculumAgreement(row, [approved])).toEqual(approved);
    expect(resolveApprovedInstructorCurriculumAgreement(row)).toBeNull();
    expect(resolveApprovedInstructorCurriculumAgreement(null, [approved])).toBeNull();
    expect(resolveApprovedInstructorCurriculumAgreement({ ...row, current_version: '1.0' }, [approved])).toBeNull();
    expect(resolveApprovedInstructorCurriculumAgreement({ ...row, document_hash: null }, [approved])).toBeNull();
    expect(resolveApprovedInstructorCurriculumAgreement(row, [{ ...approved, text: 'Modified after approval.' }])).toBeNull();
    expect(resolveApprovedInstructorCurriculumAgreement(row, [{ ...approved, approvalReference: ' ' }])).toBeNull();
    expect(resolveApprovedInstructorCurriculumAgreement(row, [approved, approved])).toBeNull();
  });
  it('fails closed on an unreadable, missing or draft database row', async () => {
    for (const result of [{ data: row, error: new Error('database unavailable') }, {data: null, error: null}, {data: draft, error: null}]) {
      const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue(result) };
      query.select.mockReturnValue(query);
      query.eq.mockReturnValue(query);
      const db = { from: vi.fn().mockReturnValue(query) };
      await expect(getApprovedInstructorCurriculumAgreement(db)).resolves.toBeNull();
      expect(db.from).toHaveBeenCalledWith('agreement_versions');
      expect(query.eq).toHaveBeenCalledWith('is_current', true);
    }
    await expect(getApprovedInstructorCurriculumAgreement({from: () => { throw new Error('network'); }})).resolves.toBeNull();
  });
});
