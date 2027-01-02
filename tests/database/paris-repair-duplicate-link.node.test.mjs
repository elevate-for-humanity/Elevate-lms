import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const migration = name => readFileSync(new URL('../../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
const survivor='00000000-0000-4000-8000-000000000101';
const duplicate='00000000-0000-4000-8000-000000000102';
const unlinked='00000000-0000-4000-8000-000000000103';
const missing='00000000-0000-4000-8000-000000000199';

/** Minimal ledger shape (same approach as paris-repair-governance.node.test.mjs):
 * only the columns this migration and the counting rule touch. */
async function setupLedger(db){
 await db.exec(`
  create table public.paris_code_repairs (
   id uuid primary key, status text not null default 'queued',
   goal text not null default 'repair', release_sha text,
   created_at timestamptz not null default now(),
   updated_at timestamptz not null default now()
  );
 `);
 await db.exec(migration('20261229020000_paris_repair_duplicate_link'));
}

test('duplicate link column: additive, FK-bound, partially indexed',async()=>{
 const db=new PGlite();
 try{
  await setupLedger(db);
  const {rows: cols}=await db.query(
   `select data_type, is_nullable from information_schema.columns
     where table_schema='public' and table_name='paris_code_repairs'
       and column_name='duplicate_of_repair_id'`);
  assert.deepEqual(cols,[{data_type:'uuid',is_nullable:'YES'}]);
  const {rows: idx}=await db.query(
   `select indexdef from pg_indexes where schemaname='public'
      and indexname='paris_code_repairs_duplicate_of_idx'`);
  assert.equal(idx.length,1);
  assert.match(idx[0].indexdef,/WHERE \(duplicate_of_repair_id IS NOT NULL\)/i);
  // The foreign key binds the link to a real surviving repair.
  await db.query('insert into public.paris_code_repairs(id,status) values ($1,$2)',[survivor,'verified']);
  await assert.rejects(
   db.query('insert into public.paris_code_repairs(id,status,duplicate_of_repair_id) values ($1,$2,$3)',
    [duplicate,'verified',missing]),
   /foreign key|violates/i);
 } finally { await db.close(); }
});

test('counting rule: a linked duplicate is excluded from verified totals; the survivor counts once',async()=>{
 const db=new PGlite();
 try{
  await setupLedger(db);
  for (const id of [survivor,duplicate,unlinked])
   await db.query('insert into public.paris_code_repairs(id,status) values ($1,$2)',[id,'verified']);
  const raw=async()=>Number((await db.query(
   `select count(*)::int as n from public.paris_code_repairs where status='verified'`)).rows[0].n);
  const counted=async()=>Number((await db.query(
   `select count(*)::int as n from public.paris_code_repairs
     where status='verified' and duplicate_of_repair_id is null`)).rows[0].n);
  // Before any link is written, every verified row counts as before.
  assert.equal(await raw(),3);
  assert.equal(await counted(),3);
  // Close-and-link: the duplicate points at the survivor; status is
  // NOT re-labelled (the link is the closure).
  await db.query('update public.paris_code_repairs set duplicate_of_repair_id=$2 where id=$1',[duplicate,survivor]);
  assert.equal(await raw(),3);
  assert.equal(await counted(),2);
  const {rows}=await db.query(
   'select id,status,duplicate_of_repair_id from public.paris_code_repairs order by id');
  assert.deepEqual(rows.map(r=>[r.id,r.status,r.duplicate_of_repair_id]),[
   [survivor,'verified',null],
   [duplicate,'verified',survivor],
   [unlinked,'verified',null],
  ]);
 } finally { await db.close(); }
});

test('the migration moves no row into or out of verified (Dec 27 superseded rule untouched)',async()=>{
 const sql=migration('20261229020000_paris_repair_duplicate_link');
 // DDL only: the migration contains no DML against the ledger at all,
 // so no code path in this change can close a superseded repair as
 // verified or re-label any row.
 assert.doesNotMatch(sql,/update\s+public\.paris_code_repairs/i);
 assert.doesNotMatch(sql,/insert\s+into\s+public\.paris_code_repairs/i);
 assert.doesNotMatch(sql,/delete\s+from\s+public\.paris_code_repairs/i);
 assert.doesNotMatch(sql,/set\s+status/i);
});
