import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { holderMouProjectionQuery, holderMouReceiptSchemaQuery } from './holder-mou-receipt-schema.mjs';

test('requires the reviewed installed receipt guard and detects catalog drift', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated;
      create table license_agreement_acceptances (id int primary key, agreement_type text,
        user_id int default 7, accepted_at timestamptz default now());
      create table program_holders (id int primary key, user_id int, mou_signed boolean,
        mou_signed_at timestamptz, mou_status text);
      insert into program_holders values(1,7,false,null,'pending'),(2,7,false,null,'pending');
      alter table license_agreement_acceptances enable row level security;
      grant all on license_agreement_acceptances to authenticated;
      create policy ordinary on license_agreement_acceptances for all using(true) with check(true)`);
    const legacy = await readFile(new URL('../../supabase/migrations/20260811220500_sync_program_holder_mou_acceptance.sql', import.meta.url), 'utf8');
    await db.exec(legacy);
    const protectedState = async () => (await db.query(holderMouReceiptSchemaQuery)).rows[0].holder_mou_receipts_protected;
    const projectionRetired = async () => (await db.query(holderMouProjectionQuery)).rows[0].holder_mou_projection_retired;
    assert.equal(await projectionRetired(), false);
    assert.equal(await protectedState(), false);
    const prepare = await readFile(new URL('../../supabase/migrations/20261207070359_retire_unscoped_holder_mou_projection.sql', import.meta.url), 'utf8');
    await db.exec(prepare);
    assert.equal(await projectionRetired(), true);
    assert.equal(await protectedState(), false);
    // During a rolling deployment the old action inserts as authenticated and
    // its validated server action updates the target holder by ID. A payment
    // addendum for that same user must never sign a second holder.
    await db.exec(`set role authenticated;
      insert into license_agreement_acceptances(id,agreement_type) values(1,'program_holder_mou'),(2,'handbook');
      reset role;
      update program_holders set mou_signed=true, mou_status='signed' where id=1;
      set role authenticated;
      insert into license_agreement_acceptances(id,agreement_type) values(7,'program_holder_mou');
      reset role;
      insert into license_agreement_acceptances(id,agreement_type) values(8,'program_holder_mou')`);
    assert.deepEqual((await db.query('select mou_status from program_holders order by id')).rows.map(row => row.mou_status),
      ['signed', 'pending']);
    const migration = await readFile(new URL('../../supabase/migrations/20261207070400_scope_program_holder_mou_receipts.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    assert.equal(await protectedState(), true);
    await db.exec('set role authenticated');
    await assert.rejects(db.exec("insert into license_agreement_acceptances(id,agreement_type) values(3,'program_holder_mou')"), /row-level security/i);
    await assert.rejects(db.exec("update license_agreement_acceptances set agreement_type='program_holder_mou' where id=2"), /row-level security/i);
    await db.exec("update license_agreement_acceptances set agreement_type='handbook' where id=1; delete from license_agreement_acceptances where id=1");
    assert.equal((await db.query("select agreement_type from license_agreement_acceptances where id=1")).rows[0].agreement_type, 'program_holder_mou');
    await db.exec("insert into license_agreement_acceptances(id,agreement_type) values(3,'handbook'); reset role; insert into license_agreement_acceptances(id,agreement_type) values(4,'program_holder_mou')");
    for (const drift of [
      'alter table license_agreement_acceptances disable row level security',
      'alter policy holder_mou_receipt_server_delete on license_agreement_acceptances to authenticated',
      'alter policy holder_mou_receipt_server_insert on license_agreement_acceptances with check(true)',
      'drop policy holder_mou_receipt_server_update on license_agreement_acceptances',
      'create trigger legacy_alias after insert on license_agreement_acceptances for each row execute function sync_program_holder_mou_acceptance_v1()',
    ]) {
      await db.exec('begin');
      await db.exec(drift);
      assert.equal(await protectedState(), false, drift);
      await db.exec('rollback');
    }
  } finally {
    await db.close();
  }
});
