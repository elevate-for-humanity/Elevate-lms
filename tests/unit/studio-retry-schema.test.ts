// @vitest-environment node
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

it('allows failed attempts and a single completion while preserving stable learner session IDs', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table ai_tool_runs(idempotency_key text,status text);
      create unique index ai_tool_runs_idempotency_uq on ai_tool_runs(idempotency_key) where idempotency_key is not null;
      create table ai_chat_sessions(id uuid);
      insert into ai_tool_runs values ('dispatch-1','failed');
    `);
    const migration = readFileSync('supabase/migrations/20261207115742_align_studio_retry_and_chat_session_indexes.sql','utf8');
    await db.exec(migration);
    await db.exec(migration);
    await db.exec("insert into ai_tool_runs values ('dispatch-1','approval_required'),('dispatch-1','completed')");
    await expect(db.exec("insert into ai_tool_runs values ('dispatch-1','completed')")).rejects.toMatchObject({ code: '23505' });
    expect((await db.query('select count(*)::int as n from ai_tool_runs')).rows).toEqual([{n:3}]);
    for (let i=0; i<2; i++) {
      await db.exec("insert into ai_chat_sessions values ('44444444-1111-4111-8111-111111111111') on conflict (id) do nothing");
    }
    expect((await db.query('select count(*)::int as n from ai_chat_sessions')).rows).toEqual([{n:1}]);
  } finally {
    await db.close();
  }
});
