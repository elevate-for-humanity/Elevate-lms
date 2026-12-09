// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveApprovedInstructorCurriculumAgreement } from '@/lib/legal/instructorCurriculumAgreementPublication';
import {
  INSTRUCTOR_CURRICULUM_IP_CURRENT_VERSION,
  INSTRUCTOR_CURRICULUM_IP_VERSION_HASHES,
} from '@/lib/legal/instructorCurriculumLicense';

const v2Text = readFileSync(
  new URL('../../docs/legal/instructor-curriculum-ip-agreement-v2.md', import.meta.url),
  'utf8',
);
const v2Hash = createHash('sha256').update(v2Text, 'utf8').digest('hex');
const v1Text = readFileSync(
  new URL('../../docs/legal/instructor-curriculum-ip-agreement-v1.md', import.meta.url),
  'utf8',
);
const v1Hash = createHash('sha256').update(v1Text, 'utf8').digest('hex');

describe('instructor curriculum agreement v2.0 release', () => {
  it('pins the v2 file hash in the license module and makes 2.0 current', () => {
    expect(INSTRUCTOR_CURRICULUM_IP_VERSION_HASHES['2.0']).toBe(v2Hash);
    expect(INSTRUCTOR_CURRICULUM_IP_CURRENT_VERSION).toBe('2.0');
  });

  it('keeps the v1 draft hash pinned for legacy license evidence only', () => {
    expect(INSTRUCTOR_CURRICULUM_IP_VERSION_HASHES['1.0']).toBe(v1Hash);
  });

  it('resolves the published v2.0 release against the real registry', () => {
    const row = { version: '2.0', current_version: '2.0', document_hash: v2Hash };
    const approved = resolveApprovedInstructorCurriculumAgreement(row);
    expect(approved).not.toBeNull();
    expect(approved?.version).toBe('2.0');
    expect(approved?.hash).toBe(v2Hash);
    expect(approved?.text).toBe(v2Text);
    expect(approved?.approvalReference).toContain('Elizabeth Greene');
  });

  it('still refuses the retired v1 draft against the real registry', () => {
    const draftRow = { version: '1.0', current_version: '1.0', document_hash: v1Hash };
    expect(resolveApprovedInstructorCurriculumAgreement(draftRow)).toBeNull();
  });

  it('carries legal text identical to the approved v1 draft below the header', () => {
    const body = (text: string) => text.slice(text.indexOf('**Licensor:**'));
    expect(body(v2Text)).toBe(body(v1Text));
    expect(v2Text).toContain('**Version:** 2.0');
    expect(v2Text).toContain('FINAL');
  });
});
