import { describe, expect, it } from 'vitest';
import {
  assertQaCleanupSubject,
  assertRowDeletableForSubject,
  isQaCleanupEmail,
  planQaCleanup,
} from '../e2e/helpers/application-snags-cleanup';

const SUBJECT = 'snags-learner-123@qa.invalid';

describe('application-snags synthetic cleanup guard', () => {
  it('accepts only @qa.invalid subjects', () => {
    expect(isQaCleanupEmail(SUBJECT)).toBe(true);
    expect(isQaCleanupEmail('  SNAGS@QA.INVALID ')).toBe(true);
    expect(isQaCleanupEmail('student@example.com')).toBe(false);
    expect(isQaCleanupEmail('student@qa.invalid.example.com')).toBe(false);
    expect(isQaCleanupEmail('')).toBe(false);
    expect(isQaCleanupEmail(null)).toBe(false);
    expect(assertQaCleanupSubject(` ${SUBJECT.toUpperCase()} `)).toBe(SUBJECT);
    expect(() => assertQaCleanupSubject('real.person@gmail.com')).toThrow(/non-QA subject/);
    expect(() => assertQaCleanupSubject('@qa.invalid')).toThrow(/non-QA subject/);
    expect(() => assertQaCleanupSubject(undefined)).toThrow(/non-QA subject/);
  });

  it('never deletes a row owned by a different email', () => {
    expect(() =>
      assertRowDeletableForSubject(
        { table: 'applications', id: 'a1', ownerEmail: 'real.person@gmail.com' },
        SUBJECT,
      ),
    ).toThrow(/is not the QA subject/);
    // Even another QA identity's row is out of scope for this subject.
    expect(() =>
      assertRowDeletableForSubject(
        { table: 'applications', id: 'a2', ownerEmail: 'other-run@qa.invalid' },
        SUBJECT,
      ),
    ).toThrow(/is not the QA subject/);
    expect(() =>
      assertRowDeletableForSubject(
        { table: 'applications', id: 'a3', ownerEmail: SUBJECT },
        SUBJECT,
      ),
    ).not.toThrow();
  });

  it('refuses unregistered rows with no owner email', () => {
    expect(() =>
      assertRowDeletableForSubject({ table: 'documents', id: 'd1' }, SUBJECT),
    ).toThrow(/not registered by id/);
    expect(() =>
      assertRowDeletableForSubject(
        { table: 'documents', id: 'd1', registeredById: true },
        SUBJECT,
      ),
    ).not.toThrow();
    expect(() => assertRowDeletableForSubject({ table: '', id: 'd1' }, SUBJECT)).toThrow(
      /without table\/id/,
    );
  });

  it('plans deletions in FK order and dedupes', () => {
    const plan = planQaCleanup(
      [
        { table: 'profiles', id: 'u1', ownerEmail: SUBJECT },
        { table: 'program_enrollments', id: 'e1', ownerEmail: SUBJECT },
        { table: 'documents', id: 'd1', registeredById: true },
        { table: 'documents', id: 'd1', registeredById: true },
        { table: 'enrollment_requirements', id: 'r1', registeredById: true },
        { table: 'applications', id: 'a1', ownerEmail: SUBJECT },
        { table: 'workone_survey_responses', id: 'w1', ownerEmail: SUBJECT },
        { table: 'progress_entries', id: 'p1', registeredById: true },
      ],
      SUBJECT,
    );
    expect(plan.map((row) => row.table)).toEqual([
      'progress_entries',
      'enrollment_requirements',
      'documents',
      'program_enrollments',
      'workone_survey_responses',
      'applications',
      'profiles',
    ]);
  });

  it('a single non-QA row poisons the whole plan (nothing is deleted)', () => {
    expect(() =>
      planQaCleanup(
        [
          { table: 'documents', id: 'd1', registeredById: true },
          { table: 'applications', id: 'a1', ownerEmail: 'real.person@gmail.com' },
        ],
        SUBJECT,
      ),
    ).toThrow(/is not the QA subject/);
    expect(() => planQaCleanup([], 'real.person@gmail.com')).toThrow(/non-QA subject/);
  });
});
