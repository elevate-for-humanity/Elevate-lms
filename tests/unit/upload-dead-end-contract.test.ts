// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const learner = readFileSync('apps/lms/app/api/learner/documents/route.ts', 'utf8');
const generic = readFileSync('apps/admin/app/api/documents/upload/route.ts', 'utf8');
const page = readFileSync('apps/lms/app/lms/(app)/documents/upload/page.tsx', 'utf8');
const adminMiddleware = readFileSync('apps/admin/middleware.ts', 'utf8');

describe('upload dead-end closure (2026-12-10)', () => {
  it('learner uploads auto-approve and register a documents row', () => {
    expect(learner).toContain("status: 'approved'");
    expect(learner).toContain("verification_status: 'approved'");
    expect(learner).toContain("status: 'verified'");
    expect(learner).not.toContain("verification_status: 'pending_review'");
    expect(learner).toContain("message: 'Saved and approved.'");
  });
  it('learner route accepts every document requirement type on file', () => {
    for (const type of ['proof_of_residency', 'hs_diploma_or_ged', 'ssn_card', 'income_verification']) {
      expect(learner).toContain(`'${type}'`);
    }
  });
  it('generic upload preserves real types instead of mapping to other', () => {
    expect(generic).not.toContain("resume: 'other'");
    expect(generic).not.toContain("income_proof: 'other'");
    expect(generic).toContain('needs_staff_typing');
    expect(generic).toContain('document_type_needs_staff_typing');
    expect(generic).toContain("autoApproved ? 'approved' : 'pending_review'");
  });
  it('failures tell the student plainly that nothing was saved', () => {
    expect(learner).toContain('Nothing was saved');
    expect(generic).toContain('Nothing was saved');
    expect(learner).toContain("storage.from('documents').remove([path])");
    expect(generic).toContain("storage.from('documents').remove([fileName])");
  });
  it('learner upload succeeds when the sync trigger verifies first', () => {
    expect(learner).toContain("current?.status !== 'verified'");
  });
  it('member roles can reach the generic document upload through Admin middleware', () => {
    expect(adminMiddleware).toContain("pathname === '/api/documents/upload'");
    expect(adminMiddleware).toContain("'student', 'learner', 'apprentice'");
  });
  it('upload page promises saved-and-approved, not pending review', () => {
    expect(page).toContain('saved and approved');
    expect(page).not.toContain('remain pending until staff');
  });
});

