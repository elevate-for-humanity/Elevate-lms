import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('browser roles cannot directly read, alter or insert PARIS drafts under a permissive document policy', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema storage;
      create table storage.objects (bucket_id text not null, name text not null);
      alter table storage.objects enable row level security;
      grant usage on schema storage to anon, authenticated, service_role;
      grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
      create policy existing_document_access on storage.objects for all using (true) with check (true);
    `);
    await db.exec(await readFile(new URL('../../supabase/migrations/20261207100023_paris_chat_document_namespace_server_only.sql', import.meta.url), 'utf8'));
    await db.exec(`set role service_role; insert into storage.objects values
      ('documents','paris-chat-documents/a/v1'), ('documents','other/file'), ('other','paris-chat-documents/a/v1'); reset role;`);
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      const visible = await db.query('select bucket_id, name from storage.objects order by bucket_id');
      assert.deepEqual(visible.rows, [
        {bucket_id: 'documents', name: 'other/file'},
        {bucket_id: 'other', name: 'paris-chat-documents/a/v1'},
      ]);
      await assert.rejects(db.exec("insert into storage.objects values ('documents','paris-chat-documents/a/v2')"), /row-level security/);
      await assert.rejects(db.exec("update storage.objects set name='paris-chat-documents/a/v2' where name='other/file'"), /row-level security/);
      const deletion = await db.query("delete from storage.objects where bucket_id='documents' and name='paris-chat-documents/a/v1' returning name");
      assert.equal(deletion.rows.length, 0);
      await db.exec('reset role');
    }
  } finally { await db.close(); }
});
