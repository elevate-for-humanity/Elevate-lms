import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sql = name => readFileSync(new URL(name, import.meta.url), 'utf8');

test('only untouched replacements with a matching owner and finished source retire once', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE devstudio_jobs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, command text, status text,
        tool_name text, tool_args jsonb, log_lines jsonb, stage text, progress integer,
        result jsonb, error text, attempts integer, idempotency_key text,
        run_at timestamptz DEFAULT now(), started_at timestamptz DEFAULT now(),
        created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
        finished_at timestamptz, locked_at timestamptz, locked_by text
      );
      INSERT INTO devstudio_jobs (user_id,command,status,created_at,finished_at)
      SELECT CASE WHEN name <> 'unknown' THEN gen_random_uuid() END,
        name,'completed','2026-11-01',CASE WHEN name <> 'unfinished' THEN now() END
      FROM unnest(ARRAY['eligible','unknown','unfinished','locked','attempted','changed']) name;
    `);
    await db.exec(sql('replace-completed-devstudio-jobs.sql'));
    await db.exec(`
      UPDATE devstudio_jobs SET locked_by='worker' WHERE status='queued' AND command='locked';
      UPDATE devstudio_jobs SET attempts=1 WHERE status='queued' AND command='attempted';
      UPDATE devstudio_jobs SET command='new plan' WHERE status='queued' AND command='changed';
    `);
    const retire = sql('retire-completed-studio-replacements.sql');
    const result = await db.query(retire);
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].status, 'cancelled');
    assert.equal((await db.query(retire)).rows.length, 0);
    const record = await db.query('SELECT command,tool_args FROM devstudio_jobs WHERE id=$1', [result.rows[0].source_id]);
    assert.equal(record.rows[0].command, 'eligible');
    assert.equal(record.rows[0].tool_args.archived_snapshot.status, 'completed');
  } finally {
    await db.close();
  }
});
