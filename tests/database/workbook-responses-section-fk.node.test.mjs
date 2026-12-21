import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Regression coverage for the Dec 20, 2026 orphaned-workbook-answers
// defect: production had drifted from the migrated schema and lost the
// digital_workbook_responses.section_id -> digital_workbook_sections.id
// foreign key, so an out-of-band section replacement silently orphaned a
// learner's saved answers (they stopped displaying everywhere, because
// every loader joins responses by current section ids only).
// The fixture reproduces the drifted state (tables WITHOUT the FK), then
// the migration under test must restore enforcement without failing on
// already-orphaned rows.
const migration = await readFile(
  new URL('../../supabase/migrations/20261220130000_workbook_responses_section_fk.sql', import.meta.url),
  'utf8',
);

const workbook = '00000000-0000-4000-8000-000000000101';
const section = '00000000-0000-4000-8000-000000000102';
const emptySection = '00000000-0000-4000-8000-000000000103';
const learner = '00000000-0000-4000-8000-000000000104';
const orphanSection = '00000000-0000-4000-8000-000000000199';

async function driftedFixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE public.digital_workbooks (id uuid PRIMARY KEY, slug text NOT NULL);
    CREATE TABLE public.digital_workbook_sections (
      id uuid PRIMARY KEY,
      workbook_id uuid NOT NULL REFERENCES public.digital_workbooks(id),
      section_number integer NOT NULL,
      UNIQUE (workbook_id, section_number)
    );
    -- Drifted production shape: NO foreign key on section_id.
    CREATE TABLE public.digital_workbook_responses (
      user_id uuid NOT NULL,
      section_id uuid NOT NULL,
      answers jsonb NOT NULL DEFAULT '{}',
      reviewed boolean NOT NULL DEFAULT false,
      version integer NOT NULL DEFAULT 1,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, section_id)
    );
    INSERT INTO public.digital_workbooks VALUES ('${workbook}', 'intuit-bookkeeping-guided-practice');
    INSERT INTO public.digital_workbook_sections VALUES
      ('${section}', '${workbook}', 1),
      ('${emptySection}', '${workbook}', 2);
    INSERT INTO public.digital_workbook_responses VALUES
      ('${learner}', '${section}', '{"notes":"saved work"}', false, 142, now());
  `);
  return db;
}

const fkCount = async (db) =>
  (await db.query(
    `SELECT count(*)::int AS n FROM pg_constraint
      WHERE conrelid = 'public.digital_workbook_responses'::regclass AND contype = 'f'`,
  )).rows[0].n;

test('migration restores the FK: a section with answers can no longer be deleted', async () => {
  const db = await driftedFixture();
  try {
    assert.equal(await fkCount(db), 0);
    await db.exec(migration);
    assert.equal(await fkCount(db), 1);
    // Deleting a section that still has learner answers is rejected...
    await assert.rejects(
      db.query('DELETE FROM public.digital_workbook_sections WHERE id = $1', [section]),
      /foreign key/i,
    );
    // ...the answers survive untouched...
    const rows = (await db.query('SELECT answers, version FROM public.digital_workbook_responses')).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].answers.notes, 'saved work');
    assert.equal(rows[0].version, 142);
    // ...an answer can no longer be inserted for a missing section...
    await assert.rejects(
      db.query('INSERT INTO public.digital_workbook_responses VALUES ($1, $2, $3, false, 1, now())', [
        learner,
        orphanSection,
        '{}',
      ]),
      /foreign key/i,
    );
    // ...while a section with no answers can still be deleted.
    await db.query('DELETE FROM public.digital_workbook_sections WHERE id = $1', [emptySection]);
    assert.equal(
      (await db.query('SELECT count(*)::int AS n FROM public.digital_workbook_sections')).rows[0].n,
      1,
    );
  } finally {
    await db.close();
  }
});

test('migration tolerates existing orphans (NOT VALID) and is idempotent', async () => {
  const db = await driftedFixture();
  try {
    // An already-orphaned row, as found in production.
    await db.query('INSERT INTO public.digital_workbook_responses VALUES ($1, $2, $3, false, 7, now())', [
      learner,
      orphanSection,
      '{"practice1":"orphaned work"}',
    ]);
    await db.exec(migration);
    assert.equal(await fkCount(db), 1);
    // The orphan row is preserved byte-for-byte for the re-link sweep.
    const orphan = (await db.query(
      'SELECT answers, version FROM public.digital_workbook_responses WHERE section_id = $1',
      [orphanSection],
    )).rows;
    assert.equal(orphan.length, 1);
    assert.equal(orphan[0].answers.practice1, 'orphaned work');
    // Re-running the migration changes nothing and never errors.
    await db.exec(migration);
    assert.equal(await fkCount(db), 1);
  } finally {
    await db.close();
  }
});
