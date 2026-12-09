import { describe, expect, it } from 'vitest';
import { getCredentialUploadPrograms } from '@/lib/credentials/eligible-programs';

type Row = Record<string, any>;

/** Minimal PostgREST-shaped fake: chains record filters, awaiting resolves rows. */
function makeDb(tables: Record<string, Row[]>, failedTables: string[] = []) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      const builder: any = {
        select: () => builder,
        or: (expr: string) => {
          const clauses = expr.split(',').map((part) => {
            const [column, , value] = part.split('.');
            return { column, value };
          });
          rows = rows.filter((row) => clauses.some((c) => String(row[c.column]) === c.value));
          return builder;
        },
        eq: (column: string, value: any) => {
          rows = rows.filter((row) => row[column] === value);
          return builder;
        },
        is: (column: string, value: any) => {
          rows = rows.filter((row) => (row[column] ?? null) === value);
          return builder;
        },
        not: (column: string, _op: string, value: any) => {
          rows = rows.filter((row) => (row[column] ?? null) !== value);
          return builder;
        },
        in: (column: string, values: any[]) => {
          rows = rows.filter((row) => values.includes(row[column]));
          return builder;
        },
        then: (resolve: (value: { data: Row[]; error: { message: string } | null }) => void) =>
          resolve({ data: rows, error: failedTables.includes(table) ? { message: table } : null }),
      };
      return builder;
    },
  };
}

const LEARNER = '11111111-1111-4111-8111-111111111111';
const HVAC_PROGRAM = '4226f7f6-fbc1-44b5-83e8-b12ea149e4c7';
const BOOKKEEPING_PROGRAM = 'bd503ebf-d8e1-4c79-9efe-a72c001589b4';
const EPA_COURSE = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201';
const BOOKKEEPING_COURSE = '5a72b6d1-6a05-4294-832b-0a836ac4a74d';
const UNLINKED_COURSE = '99999999-9999-4999-8999-999999999999';

const programsTable = [
  { id: HVAC_PROGRAM, title: 'HVAC Technician', name: null, slug: 'hvac-technician' },
  { id: BOOKKEEPING_PROGRAM, title: 'Bookkeeping & QuickBooks', name: null, slug: 'bookkeeping-quickbooks' },
];

describe('credential upload program eligibility', () => {
  it('lists a program-enrolled learner program (the original path)', async () => {
    const db = makeDb({
      program_enrollments: [
        { user_id: LEARNER, student_id: null, program_id: HVAC_PROGRAM, title: 'HVAC Technician', program_slug: 'hvac-technician', revoked_at: null },
      ],
      course_enrollments: [],
      programs: programsTable,
    });
    const { programs, error } = await getCredentialUploadPrograms(db as any, LEARNER);
    expect(error).toBeNull();
    expect(programs).toEqual([{ id: HVAC_PROGRAM, label: 'HVAC Technician' }]);
  });

  it('lists the program for a course-only learner via courses.program_id (the EPA 608 shape)', async () => {
    const db = makeDb({
      program_enrollments: [],
      course_enrollments: [{ student_id: LEARNER, course_id: EPA_COURSE, status: 'active', revoked_at: null }],
      courses: [{ id: EPA_COURSE, program_id: HVAC_PROGRAM }],
      program_courses: [],
      programs: programsTable,
    });
    const { programs, error } = await getCredentialUploadPrograms(db as any, LEARNER);
    expect(error).toBeNull();
    expect(programs).toEqual([{ id: HVAC_PROGRAM, label: 'HVAC Technician' }]);
  });

  it('lists the program for a course-only learner via a program_courses link', async () => {
    const db = makeDb({
      program_enrollments: [],
      course_enrollments: [{ student_id: LEARNER, course_id: BOOKKEEPING_COURSE, status: 'active', revoked_at: null }],
      courses: [{ id: BOOKKEEPING_COURSE, program_id: null }],
      program_courses: [{ program_id: BOOKKEEPING_PROGRAM, course_id: BOOKKEEPING_COURSE }],
      programs: programsTable,
    });
    const { programs } = await getCredentialUploadPrograms(db as any, LEARNER);
    expect(programs).toEqual([{ id: BOOKKEEPING_PROGRAM, label: 'Bookkeeping & QuickBooks' }]);
  });

  it('excludes revoked enrollments on both paths', async () => {
    const db = makeDb({
      program_enrollments: [
        { user_id: LEARNER, student_id: null, program_id: HVAC_PROGRAM, title: 'HVAC Technician', program_slug: 'hvac-technician', revoked_at: '2026-12-01T00:00:00Z' },
      ],
      course_enrollments: [{ student_id: LEARNER, course_id: EPA_COURSE, status: 'active', revoked_at: '2026-12-01T00:00:00Z' }],
      courses: [{ id: EPA_COURSE, program_id: HVAC_PROGRAM }],
      program_courses: [],
      programs: programsTable,
    });
    const { programs } = await getCredentialUploadPrograms(db as any, LEARNER);
    expect(programs).toEqual([]);
  });

  it('dedupes when both paths reach the same program, program enrollments first', async () => {
    const db = makeDb({
      program_enrollments: [
        { user_id: null, student_id: LEARNER, program_id: HVAC_PROGRAM, title: 'HVAC Technician', program_slug: 'hvac-technician', revoked_at: null },
      ],
      course_enrollments: [
        { student_id: LEARNER, course_id: EPA_COURSE, status: 'active', revoked_at: null },
        { student_id: LEARNER, course_id: BOOKKEEPING_COURSE, status: 'active', revoked_at: null },
      ],
      courses: [
        { id: EPA_COURSE, program_id: HVAC_PROGRAM },
        { id: BOOKKEEPING_COURSE, program_id: BOOKKEEPING_PROGRAM },
      ],
      program_courses: [],
      programs: programsTable,
    });
    const { programs } = await getCredentialUploadPrograms(db as any, LEARNER);
    expect(programs).toEqual([
      { id: HVAC_PROGRAM, label: 'HVAC Technician' },
      { id: BOOKKEEPING_PROGRAM, label: 'Bookkeeping & QuickBooks' },
    ]);
  });

  it('returns nothing for a learner whose only course belongs to no program', async () => {
    const db = makeDb({
      program_enrollments: [],
      course_enrollments: [{ student_id: LEARNER, course_id: UNLINKED_COURSE, status: 'active', revoked_at: null }],
      courses: [{ id: UNLINKED_COURSE, program_id: null }],
      program_courses: [],
      programs: programsTable,
    });
    const { programs, error } = await getCredentialUploadPrograms(db as any, LEARNER);
    expect(error).toBeNull();
    expect(programs).toEqual([]);
  });

  it('excludes a course enrollment in a non-operational status (parity with the course-access guards)', async () => {
    const db = makeDb({
      program_enrollments: [],
      course_enrollments: [{ student_id: LEARNER, course_id: EPA_COURSE, status: 'pending', revoked_at: null }],
      courses: [{ id: EPA_COURSE, program_id: HVAC_PROGRAM }],
      program_courses: [],
      programs: programsTable,
    });
    const { programs } = await getCredentialUploadPrograms(db as any, LEARNER);
    expect(programs).toEqual([]);
  });

  it('falls back to the enrollment title when the program row is missing', async () => {
    const db = makeDb({
      program_enrollments: [
        { user_id: LEARNER, student_id: null, program_id: HVAC_PROGRAM, title: 'HVAC Technician', program_slug: 'hvac-technician', revoked_at: null },
      ],
      course_enrollments: [],
      programs: [],
    });
    const { programs } = await getCredentialUploadPrograms(db as any, LEARNER);
    expect(programs).toEqual([{ id: HVAC_PROGRAM, label: 'HVAC Technician' }]);
  });
});

it('retains verified program eligibility when the course and label lookups fail', async () => {
  const db = makeDb({
    program_enrollments: [{ user_id: LEARNER, program_id: HVAC_PROGRAM, title: 'HVAC' }],
  }, ['course_enrollments', 'programs']);
  const result = await getCredentialUploadPrograms(db, LEARNER);
  expect(result).toEqual({
    programs: [{ id: HVAC_PROGRAM, label: 'HVAC' }],
    error: 'course_enrollments',
  });
});
