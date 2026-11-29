import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const sql = readFileSync(new URL('./migrations/20261129160054_qa_application_document_requirements_parity.sql', import.meta.url), 'utf8');
async function fixture(ref='isdgjcdabhxxozarmxta') {
  const db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema private; create table private.qa_environment_identity(project_ref text); create table public.programs(id uuid primary key);");
  await db.query('insert into private.qa_environment_identity values ($1)',[ref]);
  return db;
}
test('QA parity restores the real application projection with private write privileges', async () => {
  const db = await fixture();
  try {
    await db.exec(sql);
    await db.query('select id,role,document_type,name,description,instructions,is_required,required,accepted_formats,max_file_size,due_stage,program_id from public.document_requirements limit 0');
    const { rows: definitions } = await db.query('select role,document_type from public.document_requirements');
    assert.equal(definitions.length,6); assert.ok(definitions.every(row=>row.role==='employer'));
    const { rows: [access] } = await db.query("select relrowsecurity,has_table_privilege('anon','public.document_requirements','select') anon_read,has_table_privilege('authenticated','public.document_requirements','select') member_read,has_table_privilege('authenticated','public.document_requirements','insert') member_write from pg_class where oid='public.document_requirements'::regclass");
    assert.deepEqual(access,{relrowsecurity:true,anon_read:false,member_read:true,member_write:false});
  } finally { await db.close(); }
});
test('QA stage rejects every other project before creating the relation', async () => {
  const db = await fixture('other-project');
  try {
    await assert.rejects(db.exec(sql),/isolated QA identity/); await db.exec('rollback');
    const { rows: [row] } = await db.query("select to_regclass('public.document_requirements') relation");
    assert.equal(row.relation,null);
  } finally { await db.close(); }
});
