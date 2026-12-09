// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

// Root-fix coverage (2026-12-08): enrollment_requirements were materialized
// only by the one-time migration 20260907130000, so every enrollment created
// after 2026-09-07 — through any creation path — had zero requirement rows
// and the learner workspace documents step read 'blocked — Program staff are
// setting up the document checklist'. The fix materializes the rows in an
// AFTER INSERT trigger on program_enrollments, the single point every
// creation path passes through (self-enroll checkout, admin create/import,
// application approval, PARIS provisioning, payment fulfillment, bulk ops,
// upserts, and SQL/RPC inserts alike — they differ only in which columns
// they populate, so each column shape is exercised below).
//
// Real PostgreSQL execution in a disposable in-memory database. This suite
// has no credentials, connections, or writes to production or shared QA.

const migration = readFileSync(
  'supabase/migrations/20261208191500_materialize_enrollment_requirements_on_create.sql',
  'utf8',
);

const barberProgramId = '00000000-0000-4000-8000-000000000101';
const hvacProgramId = '00000000-0000-4000-8000-000000000102';

let db: PGlite;
let seq = 0;
const enrollmentId = () =>
  `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

async function requirementsFor(id: string) {
  return (
    await db.query<{ requirement_type: string; status: string; priority: string; title: string }>(
      'SELECT requirement_type, status, priority, title FROM public.enrollment_requirements WHERE enrollment_id = $1 ORDER BY requirement_type',
      [id],
    )
  ).rows;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TABLE public.programs (id uuid PRIMARY KEY, slug text);
    CREATE TABLE public.program_enrollments (
      id uuid PRIMARY KEY,
      user_id uuid,
      program_id uuid,
      program_slug text,
      status text,
      enrollment_state text,
      revoked_at timestamptz,
      cancelled_at timestamptz
    );
    CREATE TABLE public.apprentice_document_types (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      program_slug text,
      document_type text,
      name text,
      title text,
      description text,
      is_required boolean
    );
    CREATE TABLE public.enrollment_requirements (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      enrollment_id uuid NOT NULL,
      requirement_type text NOT NULL,
      title text NOT NULL,
      description text,
      status text DEFAULT 'pending',
      priority text,
      created_at timestamptz DEFAULT now()
    );
    INSERT INTO public.programs (id, slug) VALUES
      ('${barberProgramId}', 'barber-apprenticeship'),
      ('${hvacProgramId}', 'hvac-technician');
    -- Barber: the four required types from production, plus an optional
    -- type that must never be materialized.
    INSERT INTO public.apprentice_document_types (program_slug, document_type, name, is_required) VALUES
      ('barber-apprenticeship', 'government_id', 'Government-issued photo ID', true),
      ('barber-apprenticeship', 'proof_of_age', 'Proof of age', true),
      ('barber-apprenticeship', 'proof_of_address', 'Proof of address', true),
      ('barber-apprenticeship', 'high_school_diploma', 'High school diploma or GED', true),
      ('barber-apprenticeship', 'portfolio', 'Portfolio (optional)', false);
    INSERT INTO public.apprentice_document_types (program_slug, document_type, name, is_required) VALUES
      ('hvac-technician', 'government_id', 'Government-issued photo ID', true),
      ('hvac-technician', 'high_school_diploma', 'High school diploma or GED', true);
  `);
  await db.exec(migration);
  // PGlite cold start plus the migration can exceed the default 10s hook
  // limit on a loaded runner; the assertions themselves are unaffected.
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe('enrollment_requirements materialize on enrollment creation', () => {
  it('self-enroll shape (program_slug only) gets the required rows as pending', async () => {
    const id = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, gen_random_uuid(), 'barber-apprenticeship', 'active')`,
      [id],
    );
    const rows = await requirementsFor(id);
    expect(rows.map((r) => r.requirement_type)).toEqual([
      'government_id',
      'high_school_diploma',
      'proof_of_address',
      'proof_of_age',
    ]);
    expect(rows.every((r) => r.status === 'pending' && r.priority === 'high')).toBe(true);
    expect(rows.find((r) => r.requirement_type === 'government_id')?.title).toBe(
      'Government-issued photo ID',
    );
  });

  it('admin/PARIS shape (program_id only, slug NULL) resolves the slug from programs', async () => {
    const id = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_id, status)
       VALUES ($1, gen_random_uuid(), '${hvacProgramId}', 'pending')`,
      [id],
    );
    const rows = await requirementsFor(id);
    expect(rows.map((r) => r.requirement_type)).toEqual([
      'government_id',
      'high_school_diploma',
    ]);
  });

  it('upsert-that-inserts fires exactly once; a conflicting update adds nothing', async () => {
    const id = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, gen_random_uuid(), 'barber-apprenticeship', 'pending')
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
      [id],
    );
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, gen_random_uuid(), 'barber-apprenticeship', 'active')
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
      [id],
    );
    expect(await requirementsFor(id)).toHaveLength(4);
  });

  it('a program with no configured document types gets no rows (nothing invented)', async () => {
    const id = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, gen_random_uuid(), 'cna', 'active')`,
      [id],
    );
    expect(await requirementsFor(id)).toHaveLength(0);
  });

  it('dead-on-arrival inserts (already revoked / cancelled) get no rows', async () => {
    const revoked = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status, revoked_at)
       VALUES ($1, gen_random_uuid(), 'barber-apprenticeship', 'revoked', now())`,
      [revoked],
    );
    const cancelled = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status, cancelled_at)
       VALUES ($1, gen_random_uuid(), 'barber-apprenticeship', 'cancelled', now())`,
      [cancelled],
    );
    expect(await requirementsFor(revoked)).toHaveLength(0);
    expect(await requirementsFor(cancelled)).toHaveLength(0);
  });

  it('an enrollment with no resolvable program gets no rows', async () => {
    const id = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, status)
       VALUES ($1, gen_random_uuid(), 'active')`,
      [id],
    );
    expect(await requirementsFor(id)).toHaveLength(0);
  });

  it('existing enrollments and their rows are untouched by later inserts', async () => {
    const first = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, gen_random_uuid(), 'barber-apprenticeship', 'active')`,
      [first],
    );
    // Simulate staff verification of one row after the fact.
    await db.query(
      `UPDATE public.enrollment_requirements SET status = 'verified'
       WHERE enrollment_id = $1 AND requirement_type = 'government_id'`,
      [first],
    );
    const second = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, gen_random_uuid(), 'barber-apprenticeship', 'active')`,
      [second],
    );
    const rows = await requirementsFor(first);
    expect(rows).toHaveLength(4);
    expect(rows.find((r) => r.requirement_type === 'government_id')?.status).toBe('verified');
  });
});
