// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

// Post-upload flip coverage (2026-12-08): creating enrollment_requirements
// rows at enrollment time (migration 20261208191500) is only half the
// circuit. Documents uploaded through the apprentice documents page are
// written to the documents table — auto-approved on arrival — and nothing
// wrote that outcome back to enrollment_requirements, so the LMS workspace
// documents step stayed 'missing' until a staff review-queue resolution.
// Migration 20261208191600 projects the documents state onto the rows from
// the documents write itself.
//
// The Angel acceptance case: a barber apprentice with zero documents whose
// uploads alone — inserted exactly as POST /api/apprentice/documents
// inserts them (status/verification_status 'approved', verified true,
// enrollment link in metadata) — must carry his requirement rows from
// pending to verified and stamp his enrollment's documents_submitted_at,
// with no staff action and no manual backfill.
//
// Real PostgreSQL execution in a disposable in-memory database. This suite
// has no credentials, connections, or writes to production or shared QA.

const materialize = readFileSync(
  'supabase/migrations/20261208191500_materialize_enrollment_requirements_on_create.sql',
  'utf8',
);
const sync = readFileSync(
  'supabase/migrations/20261208191600_sync_enrollment_requirements_from_documents.sql',
  'utf8',
);

const angelId = '00000000-0000-4000-8000-000000000201';
const otherStudentId = '00000000-0000-4000-8000-000000000202';
const barberProgramId = '00000000-0000-4000-8000-000000000101';

let db: PGlite;
let seq = 0;
const enrollmentId = () =>
  `00000000-0000-4000-8000-${String(1000 + ++seq).padStart(12, '0')}`;

async function requirementStates(id: string) {
  return (
    await db.query<{ requirement_type: string; status: string }>(
      'SELECT requirement_type, status FROM public.enrollment_requirements WHERE enrollment_id = $1 ORDER BY requirement_type',
      [id],
    )
  ).rows;
}

// Insert a document row in the exact shape POST /api/apprentice/documents
// persists: auto-approved on arrival, enrollment link carried in metadata.
async function apprenticeUpload(
  enrollment: string,
  userId: string,
  documentType: string,
  overrides: Record<string, unknown> = {},
) {
  await db.query(
    `INSERT INTO public.documents
       (user_id, document_type, file_name, status, verification_status, verified, verified_at, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [
      userId,
      documentType,
      `${documentType}.jpg`,
      (overrides.status as string) ?? 'approved',
      (overrides.verification_status as string) ?? 'approved',
      (overrides.verified as boolean) ?? true,
      (overrides.verified_at as string) ?? '2026-12-08T15:00:00Z',
      JSON.stringify({ program_slug: 'barber-apprenticeship', enrollment_id: enrollment }),
    ],
  );
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TABLE public.programs (id uuid PRIMARY KEY, slug text);
    CREATE TABLE public.program_enrollments (
      id uuid PRIMARY KEY,
      user_id uuid,
      student_id uuid,
      program_id uuid,
      program_slug text,
      status text,
      enrollment_state text,
      revoked_at timestamptz,
      cancelled_at timestamptz,
      documents_submitted_at timestamptz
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
      completed_at timestamptz,
      created_at timestamptz DEFAULT now(),
      updated_at timestamptz DEFAULT now()
    );
    CREATE TABLE public.documents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid,
      document_type text,
      file_name text,
      status text,
      verification_status text,
      verified boolean,
      verified_at timestamptz,
      enrollment_id uuid,
      requirement_id uuid,
      metadata jsonb,
      created_at timestamptz DEFAULT now()
    );
    INSERT INTO public.programs (id, slug) VALUES ('${barberProgramId}', 'barber-apprenticeship');
    INSERT INTO public.apprentice_document_types (program_slug, document_type, name, is_required) VALUES
      ('barber-apprenticeship', 'government_id', 'Government-issued photo ID', true),
      ('barber-apprenticeship', 'proof_of_age', 'Proof of age', true),
      ('barber-apprenticeship', 'proof_of_address', 'Proof of address', true),
      ('barber-apprenticeship', 'high_school_diploma', 'High school diploma or GED', true);
  `);
  await db.exec(materialize);
  await db.exec(sync);
  // PGlite cold start plus two migrations can exceed the default 10s hook
  // limit on a loaded runner; the assertions themselves are unaffected.
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe('documents writes project onto enrollment_requirements', () => {
  it('Angel case: apprentice-page uploads alone carry the step from missing to complete', async () => {
    const enrollment = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, '${angelId}', 'barber-apprenticeship', 'active')`,
      [enrollment],
    );
    // Fresh enrollment: all four rows pending — the workspace step reads
    // 'missing' (lib/learner/workspace.ts: pending rows are missing rows).
    expect((await requirementStates(enrollment)).every((r) => r.status === 'pending')).toBe(true);

    await apprenticeUpload(enrollment, angelId, 'proof_of_age');
    await apprenticeUpload(enrollment, angelId, 'proof_of_address');
    await apprenticeUpload(enrollment, angelId, 'high_school_diploma');
    let states = await requirementStates(enrollment);
    expect(states.find((r) => r.requirement_type === 'proof_of_age')?.status).toBe('verified');
    expect(states.find((r) => r.requirement_type === 'government_id')?.status).toBe('pending');

    await apprenticeUpload(enrollment, angelId, 'government_id');
    states = await requirementStates(enrollment);
    expect(states.every((r) => r.status === 'verified')).toBe(true);
    // No outstanding gating rows remain, so the workspace documents step
    // reads 'complete' and the enrollment gate's documents_submitted_at is
    // stamped — no staff touch anywhere in the chain.
    const { rows } = await db.query<{ documents_submitted_at: string }>(
      'SELECT documents_submitted_at FROM public.program_enrollments WHERE id = $1',
      [enrollment],
    );
    expect(rows[0].documents_submitted_at).not.toBeNull();
  });

  it('the photo item alone outstanding does not hold the documents_submitted_at stamp', async () => {
    const enrollment = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, '${angelId}', 'barber-apprenticeship', 'active')`,
      [enrollment],
    );
    await apprenticeUpload(enrollment, angelId, 'proof_of_age');
    await apprenticeUpload(enrollment, angelId, 'proof_of_address');
    await apprenticeUpload(enrollment, angelId, 'high_school_diploma');
    const { rows } = await db.query<{ documents_submitted_at: string }>(
      'SELECT documents_submitted_at FROM public.program_enrollments WHERE id = $1',
      [enrollment],
    );
    expect(rows[0].documents_submitted_at).not.toBeNull();
    expect(
      (await requirementStates(enrollment)).find((r) => r.requirement_type === 'government_id')
        ?.status,
    ).toBe('pending');
  });

  it('a submitted (not yet approved) document marks its row completed, then approval verifies it', async () => {
    const enrollment = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, '${angelId}', 'barber-apprenticeship', 'active')`,
      [enrollment],
    );
    await apprenticeUpload(enrollment, angelId, 'proof_of_age', {
      status: 'pending',
      verification_status: 'pending',
      verified: false,
      verified_at: null,
    });
    expect(
      (await requirementStates(enrollment)).find((r) => r.requirement_type === 'proof_of_age')
        ?.status,
    ).toBe('completed');
    await db.query(
      `UPDATE public.documents SET status = 'approved', verification_status = 'approved',
       verified = true, verified_at = '2026-12-08T16:00:00Z'
       WHERE user_id = '${angelId}' AND document_type = 'proof_of_age'
         AND (metadata ->> 'enrollment_id') = $1`,
      [enrollment],
    );
    expect(
      (await requirementStates(enrollment)).find((r) => r.requirement_type === 'proof_of_age')
        ?.status,
    ).toBe('verified');
  });

  it('a later pending copy never moves a verified row backwards', async () => {
    const enrollment = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, '${angelId}', 'barber-apprenticeship', 'active')`,
      [enrollment],
    );
    await apprenticeUpload(enrollment, angelId, 'proof_of_age');
    await apprenticeUpload(enrollment, angelId, 'proof_of_age', {
      status: 'pending',
      verification_status: 'pending',
      verified: false,
      verified_at: null,
    });
    expect(
      (await requirementStates(enrollment)).find((r) => r.requirement_type === 'proof_of_age')
        ?.status,
    ).toBe('verified');
  });

  it("another person's document never moves this enrollment's rows", async () => {
    const enrollment = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, '${angelId}', 'barber-apprenticeship', 'active')`,
      [enrollment],
    );
    // The metadata names Angel's enrollment, but the document belongs to a
    // different user — the ownership guard must refuse the flip.
    await apprenticeUpload(enrollment, otherStudentId, 'proof_of_age');
    expect(
      (await requirementStates(enrollment)).every((r) => r.status === 'pending'),
    ).toBe(true);
  });

  it('a document with no resolvable enrollment is a no-op, not an error', async () => {
    const countVerified = async () =>
      Number(
        (
          await db.query<{ count: string }>(
            `SELECT count(*) AS count FROM public.enrollment_requirements WHERE status = 'verified'`,
          )
        ).rows[0].count,
      );
    const before = await countVerified();
    await db.query(
      `INSERT INTO public.documents (user_id, document_type, status, verification_status, verified, verified_at)
       VALUES ('${angelId}', 'proof_of_age', 'approved', 'approved', true, now())`,
    );
    expect(await countVerified()).toBe(before);
  });

  it('the enrollment_id column link resolves without metadata', async () => {
    const enrollment = enrollmentId();
    await db.query(
      `INSERT INTO public.program_enrollments (id, user_id, program_slug, status)
       VALUES ($1, '${angelId}', 'barber-apprenticeship', 'active')`,
      [enrollment],
    );
    await db.query(
      `INSERT INTO public.documents (user_id, document_type, status, verification_status, verified, verified_at, enrollment_id)
       VALUES ('${angelId}', 'proof_of_address', 'approved', 'approved', true, now(), $1)`,
      [enrollment],
    );
    expect(
      (await requirementStates(enrollment)).find((r) => r.requirement_type === 'proof_of_address')
        ?.status,
    ).toBe('verified');
  });
});
