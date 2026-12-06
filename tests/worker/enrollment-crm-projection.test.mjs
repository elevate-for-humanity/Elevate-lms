import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { enrollmentCrmProjectionQuery } from '../../scripts/supabase/reviewed-stabilization-migrations.mjs';

const migration = new URL('../../supabase/migrations/20261206010000_project_linked_enrollment_to_crm.sql', import.meta.url);

test('the CRM records exact enrollment evidence in either arrival order', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated;
    create table profiles(id uuid primary key);
    create table programs(id uuid primary key, slug text not null);
    create table program_enrollments(id uuid primary key, user_id uuid, student_id uuid, program_id uuid not null,
      program_slug text, status text, enrollment_state text, revoked_at timestamptz, cancelled_at timestamptz);
    create table applications(id uuid primary key, status text, email text, program_slug text, program_id uuid,
      user_id uuid, enrollment_id uuid references program_enrollments, revoked_at timestamptz, duplicate_of_application_id uuid);
    create table crm_leads(id uuid primary key, email text unique, stage text not null, status text not null, program_slug text,
      application_id uuid references applications, profile_id uuid references profiles, enrollment_id uuid references program_enrollments,
      updated_at timestamptz not null default now());
  `);
  await db.exec(await readFile(migration, 'utf8'));
  await t.test('deployment readback requires the active projection triggers', async () => {
    const ready = async () => (await db.query(enrollmentCrmProjectionQuery)).rows[0].enrollment_crm_projection_ready;
    assert.equal(await ready(), true);
    await db.exec('alter table crm_leads disable trigger project_linked_enrollment_before_lead_write');
    assert.equal(await ready(), false);
    await db.exec('alter table crm_leads enable trigger project_linked_enrollment_before_lead_write');
    assert.equal(await ready(), true);
  });
  const program = randomUUID();
  await db.query("insert into programs values ($1, 'test-program')", [program]);
  const fixture = async (status = 'active', applicationStatus = 'enrolled') => {
    const user = randomUUID(), app = randomUUID(), enrollment = randomUUID(), lead = randomUUID();
    const email = lead + '@example.invalid';
    await db.query('insert into profiles values ($1)', [user]);
    await db.query(`insert into program_enrollments(id, user_id, student_id, program_id, program_slug, status, enrollment_state)
      values($1,$2,$2,$3,'test-program',$4,'active')`, [enrollment,user,program,status]);
    await db.query(`insert into applications(id,status,email,program_id,user_id,enrollment_id)
      values ($1,$2,$3,$4,$5,$6)`, [app,applicationStatus,email,program,user,enrollment]);
    return { user, app, enrollment, lead, email };
  };
  const insertLead = async (s, overrides = {}) => db.query(
    `insert into crm_leads(id,email,stage,status,program_slug,application_id,profile_id,updated_at)
     values ($1,$2,'application_received','in_progress',$3,$4,$5,'2020-01-01')`,
    [s.lead,overrides.email ?? s.email,overrides.slug ?? 'test-program',s.app,overrides.profile ?? null]);
  const read = async s => (await db.query('select * from crm_leads where id=$1',[s.lead])).rows[0];
  const assertConverted = async s => {
    const row = await read(s);
    assert.deepEqual([row.stage,row.status,row.profile_id,row.enrollment_id], ['converted','won',s.user,s.enrollment]);
    assert.ok(new Date(row.updated_at) > new Date('2020-01-01'));
  };
  await t.test('later lead creation, repeated lower-stage payment, and paused enrollment', async () => {
    const s = await fixture('paused');
    await insertLead(s);
    await assertConverted(s);
    await db.query("update crm_leads set stage='paid_awaiting_approval' where id=$1", [s.lead]);
    await assertConverted(s);
    const prior = (await read(s)).updated_at;
    await db.query("update program_enrollments set enrollment_state=enrollment_state where id=$1", [s.enrollment]);
    assert.deepEqual((await read(s)).updated_at, prior);
    const row = (await db.query('select status,enrollment_state from program_enrollments where id=$1',[s.enrollment])).rows[0];
    assert.deepEqual(row, {status:'paused',enrollment_state:'active'});
  });
  await t.test('lead precedes application completion or enrollment activation', async () => {
    for (const pendingApplication of [true,false]) {
      const s = await fixture(pendingApplication?'active':'pending',pendingApplication?'submitted':'enrolled');
      await insertLead(s);
      assert.equal((await read(s)).stage,'application_received');
      if(pendingApplication) await db.query("update applications set status='enrolled' where id=$1", [s.app]);
      else await db.query("update program_enrollments set status='active' where id=$1", [s.enrollment]);
      await assertConverted(s);
    }
  });
  await t.test('a mismatch, pending access, duplicate, or revocation never supplies conversion evidence', async () => {
    for (const reason of ['wrong-program','wrong-profile','wrong-email','split-identity','withdrawn','revoked','duplicate']) {
      const s = await fixture();
      const other = randomUUID();
      await db.query('insert into profiles values ($1)',[other]);
      if(reason==='split-identity') await db.query('update program_enrollments set student_id=$1 where id=$2',[other,s.enrollment]);
      if(reason==='withdrawn') await db.query("update program_enrollments set enrollment_state='withdrawn' where id=$1",[s.enrollment]);
      if(reason==='revoked') await db.query('update applications set revoked_at=now() where id=$1',[s.app]);
      if(reason==='duplicate') await db.query('update applications set duplicate_of_application_id=$1 where id=$2',[randomUUID(),s.app]);
      await insertLead(s, {slug:reason==='wrong-program'?'another-program':undefined,
        profile:reason==='wrong-profile'?other:undefined,email:reason==='wrong-email'?other+'@example.invalid':undefined});
      assert.equal((await read(s)).stage,'application_received',reason);
    }
  });
});
