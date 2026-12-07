import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { enrollmentCrmProjectionQuery } from '../../scripts/supabase/reviewed-stabilization-migrations.mjs';

const migrations = new URL('../../supabase/migrations/', import.meta.url);

test('the CRM records only verified enrollment evidence', async t => {
  const connectionString = process.env.CRM_TEST_DATABASE_URL;
  let db;
  if (connectionString) {
    const address = new URL(connectionString);
    assert.ok(['postgres:', 'postgresql:'].includes(address.protocol));
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname));
    assert.equal(address.pathname, '/elevate_crm_regression');
    const client = new pg.Client({ connectionString });
    await client.connect();
    t.after(() => client.end());
    db = { query: client.query.bind(client), exec: sql => client.query(sql) };
  } else {
    db = await PGlite.create();
    t.after(() => db.close());
    await db.exec('create role anon; create role authenticated;');
  }
  await db.exec(`
    create table profiles(id uuid primary key, email text, role text);
    create table programs(id uuid primary key, slug text not null);
    create table program_enrollments(id uuid primary key, user_id uuid, student_id uuid, program_id uuid not null,
      program_slug text, status text, enrollment_state text, revoked_at timestamptz, cancelled_at timestamptz);
    create table applications(id uuid primary key, status text, email text, program_slug text, program_id uuid,
      user_id uuid, enrollment_id uuid references program_enrollments, revoked_at timestamptz,
      first_name text default '', last_name text default '', phone text, source text, advisor_assigned uuid);
    create table crm_leads(id uuid primary key default gen_random_uuid(), email text unique not null,
      full_name text not null, source text not null default 'website', phone text, owner_user_id uuid,
      stage text not null, status text not null, program_slug text, application_id uuid references applications,
      profile_id uuid references profiles, enrollment_id uuid references program_enrollments, updated_at timestamptz not null default now());
  `);
  const apply = async filename => db.exec(await readFile(new URL(filename, migrations), 'utf8'));
  await apply('20261012045610_canonical_application_duplicates.sql');
  await db.exec(`
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to authenticated;
    grant select on profiles to authenticated;
    alter table applications enable row level security;
    grant insert on applications to anon, authenticated;
    create policy admin_all on applications for all to authenticated
      using (exists (select 1 from profiles where id=auth.uid() and role in ('admin','super_admin','staff','org_admin')))
      with check (exists (select 1 from profiles where id=auth.uid() and role in ('admin','super_admin','staff','org_admin')));
    create policy public_insert on applications for insert to anon, authenticated
      with check (email is not null);
  `);

  const program = randomUUID();
  await db.query("insert into programs values ($1, 'test-program')", [program]);
  const fixture = async (enrollmentStatus = 'active', applicationStatus = 'enrolled') => {
    const user = randomUUID(), app = randomUUID(), enrollment = randomUUID(), lead = randomUUID();
    const email = lead + '@example.invalid';
    await db.query('insert into profiles values ($1,$2)', [user,email]);
    await db.query(`insert into program_enrollments(id, user_id, student_id, program_id, program_slug, status, enrollment_state)
      values($1,$2,$2,$3,'test-program',$4,'active')`, [enrollment,user,program,enrollmentStatus]);
    await db.query(`insert into applications(id,status,email,program_id,user_id,enrollment_id,first_name,last_name)
      values ($1,$2,$3,$4,$5,$6,'Test','Learner')`, [app,applicationStatus,email,program,user,enrollment]);
    return { user, app, enrollment, lead, email };
  };
  const insertLead = async (s, overrides = {}) => db.query(
    `insert into crm_leads(id,full_name,email,stage,status,program_slug,application_id,profile_id,updated_at)
     values ($1,'Test Learner',$2,'application_received','in_progress',$3,$4,$5,'2020-01-01')`,
    [s.lead,overrides.email ?? s.email,overrides.slug ?? 'test-program',s.app,overrides.profile ?? null]);
  const read = async s => (await db.query('select * from crm_leads where id=$1',[s.lead])).rows[0];
  const leadsFor = async s => (await db.query('select * from crm_leads where application_id=$1',[s.app])).rows;
  const assertConverted = (row, s) => {
    assert.deepEqual([row.application_id,row.stage,row.status,row.profile_id,row.enrollment_id],
      [s.app,'converted','won',s.user,s.enrollment]);
    assert.ok(new Date(row.updated_at) > new Date('2020-01-01'));
  };

  // This application predates the deployment; installing it does no blanket backfill.
  const legacy = await fixture('paused');
  const padded = randomUUID();
  await db.query("insert into crm_leads (id,email,full_name,stage,status) values($1,' Legacy@Example.invalid  ','Historical Lead','new','open')", [padded]);
  await apply('20261206010000_project_linked_enrollment_to_crm.sql');
  await t.test('public intake accepts ordinary applications and reserves admission decisions for authorized staff', async () => {
    for (const role of ['anon', 'authenticated']) {
      const application = () => db.query("insert into applications(id,email,status) values($1,'applicant@example.invalid',$2)",
        [randomUUID(),'submitted']);
      await db.exec('set role ' + role);
      try {
        await application();
        await assert.rejects(
          db.query("insert into applications(id,email,status) values($1,'applicant@example.invalid','approved')", [randomUUID()]),
          error => error.code === '42501');
        for (const column of ['enrollment_id','duplicate_of_application_id']) {
          await assert.rejects(
            db.query("insert into applications(id,email,status," + column + ") values($1,'applicant@example.invalid','submitted',$2)", [randomUUID(),randomUUID()]),
            error => error.code === '42501');
        }
      } finally {
        await db.exec('reset role');
      }
    }
  });
  await t.test('the existing authenticated staff policy can still submit an approved application', async () => {
    const staff = randomUUID();
    await db.query("insert into profiles(id,email,role) values($1,'staff@example.invalid','staff')", [staff]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [staff]);
    await db.exec('set role authenticated');
    try {
      await db.query("insert into applications(id,email,status) values($1,'learner@example.invalid','approved')", [randomUUID()]);
    } finally {
      await db.exec('reset role');
      await db.query("select set_config('request.jwt.claim.sub','',false)");
    }
  });
  await t.test('canonical email survives intake retries and historical whitespace', async () => {
    assert.equal((await read({lead:padded})).email,'legacy@example.invalid');
    await db.query("insert into crm_leads (email,full_name,stage,status) values(' New@Example.invalid  ','New Lead','new','open')");
    assert.equal((await db.query("select email from crm_leads where full_name='New Lead'")).rows[0].email,'new@example.invalid');
    await assert.rejects(db.query("insert into crm_leads (email,full_name,stage,status) values('  LEGACY@EXAMPLE.INVALID ','Legacy','new','open')"),
      error=>error.code==='23505');
  });

  await t.test('deployment readback checks active triggers and restricted helper access', async () => {
    const ready = async () => (await db.query(enrollmentCrmProjectionQuery)).rows[0].enrollment_crm_projection_ready;
    assert.equal(await ready(), true);
    await db.exec('begin');
    try {
      await db.exec('alter policy public_insert on applications with check (true)');
      assert.equal(await ready(), false);
    } finally {
      await db.exec('rollback');
    }
    await db.exec('begin');
    try {
      await db.exec('create policy extra_intake on applications for insert to anon with check (true)');
      assert.equal(await ready(), false);
    } finally {
      await db.exec('rollback');
    }
    await db.exec('alter table crm_leads disable trigger project_linked_enrollment_before_lead_write');
    assert.equal(await ready(), false);
    await db.exec('alter table crm_leads enable trigger project_linked_enrollment_before_lead_write');
    assert.equal(await ready(), true);
    for (const [table, trigger] of [
      ['applications', 'project_linked_enrollment_after_application_write'],
      ['program_enrollments', 'project_linked_enrollment_after_enrollment_write'],
    ]) {
      const { rows } = await db.query('select pg_get_triggerdef(oid) as definition from pg_trigger where tgname=$1', [trigger]);
      const disabled = rows[0].definition.replace(/ WHEN .* EXECUTE FUNCTION /, ' WHEN (false) EXECUTE FUNCTION ');
      assert.notEqual(disabled, rows[0].definition);
      await db.exec('begin');
      try {
        await db.exec('drop trigger ' + trigger + ' on ' + table);
        await db.exec(disabled);
        assert.equal(await ready(), false, trigger);
      } finally {
        await db.exec('rollback');
      }
      assert.equal(await ready(), true);
    }
    await db.exec('grant execute on function public.verified_admissions_crm_enrollment(uuid) to anon');
    assert.equal(await ready(),false);
    await db.exec('revoke execute on function public.verified_admissions_crm_enrollment(uuid) from anon');
    await db.exec('begin');
    await db.exec('drop index public.crm_leads_normalized_email_uidx');
    assert.equal(await ready(),false);
    await db.exec('rollback');
    assert.equal(await ready(),true);
    assert.equal((await db.query("select has_function_privilege('authenticated','verified_admissions_crm_enrollment(uuid)','execute') as permitted")).rows[0].permitted,false);
  });
  await t.test('a late lead and payment retry preserve a historical paused enrollment', async () => {
    assert.equal((await leadsFor(legacy)).length, 0);
    await insertLead(legacy);
    assertConverted(await read(legacy),legacy);
    await db.query("update crm_leads set stage='paid_awaiting_approval' where id=$1", [legacy.lead]);
    assertConverted(await read(legacy),legacy);
    const before = (await read(legacy)).updated_at;
    await db.query('update program_enrollments set enrollment_state=enrollment_state where id=$1',[legacy.enrollment]);
    assert.deepEqual((await read(legacy)).updated_at, before);
    assert.deepEqual((await db.query('select status,enrollment_state from program_enrollments where id=$1',[legacy.enrollment])).rows[0],
      {status:'paused',enrollment_state:'active'});
  });
  await t.test('enrollment without any intake job creates one converted lead, including after activation', async () => {
    for (const later of [false,true]) {
      const s = await fixture(later ? 'pending' : 'active');
      if (later) {
        assert.equal((await leadsFor(s)).length,0);
        await db.query("update program_enrollments set status='active' where id=$1",[s.enrollment]);
      }
      await db.query("update applications set status='enrolled' where id=$1",[s.app]);
      const rows = await leadsFor(s);
      assert.equal(rows.length,1);
      assertConverted(rows[0],s);
      assert.equal(rows[0].full_name,'Test Learner');
      await assert.rejects(insertLead(s,{email:s.email.toUpperCase()}),error=>error.code==='23505');
    }
  });
  if (connectionString) {
    await t.test('a concurrent intake retries without claiming or duplicating the enrolled lead', async () => {
      const s = await fixture('active','submitted');
      const approval = new pg.Client({ connectionString });
      await approval.connect();
      try {
        await approval.query('begin');
        await approval.query('select id from applications where id=$1 for update',[s.app]);
        await assert.rejects(insertLead(s), error => error.code === '55P03');
        await approval.query("update applications set status='enrolled' where id=$1",[s.app]);
        await approval.query('commit');
        await assert.rejects(insertLead(s), error => error.code === '23505');
        const rows = await leadsFor(s);
        assert.equal(rows.length,1);
        assertConverted(rows[0],s);
      } finally {
        await approval.end();
      }
    });
  }
  await t.test('lead precedes application approval or enrollment activation', async () => {
    for (const pendingApplication of [true,false]) {
      const s = await fixture(pendingApplication?'active':'pending',pendingApplication?'submitted':'enrolled');
      await insertLead(s);
      assert.equal((await read(s)).stage,'application_received');
      if(pendingApplication) await db.query("update applications set status='enrolled' where id=$1", [s.app]);
      else await db.query("update program_enrollments set status='active' where id=$1", [s.enrollment]);
      assertConverted(await read(s),s);
    }
  });
  await t.test('an already converted lead receives the canonical slug unless its existing program conflicts', async () => {
    for (const emptySlug of [null,'']) {
      const s=await fixture('active','submitted');
      await db.query(`insert into crm_leads (id,email,full_name,application_id,enrollment_id,profile_id,program_slug,stage,status)
        values($1,$2,'Test Learner',$3,$4,$5,$6,'converted','won')`,[s.lead,s.email,s.app,s.enrollment,s.user,emptySlug]);
      await db.query("update applications set status='enrolled' where id=$1",[s.app]);
      assert.equal((await read(s)).program_slug,'test-program');
      await db.query("update crm_leads set program_slug=$1 where id=$2",[emptySlug,s.lead]);
      assert.equal((await read(s)).program_slug,'test-program');
      await db.query("update crm_leads set program_slug='different' where id=$1",[s.lead]);
      await db.query("update applications set status='enrolled' where id=$1",[s.app]);
      assert.equal((await read(s)).program_slug,'different');
    }
  });
  await t.test('corrected enrollment replaces only the trusted old link for the same identity and program', async () => {
    for (const mode of ['verified','wrong-user','wrong-program','unrelated-prior']) {
      const s = await fixture();
      const original = (await leadsFor(s))[0];
      const next = randomUUID(), nextUser = mode==='wrong-user'?randomUUID():s.user;
      const nextProgram = mode==='wrong-program'?randomUUID():program;
      if(mode==='wrong-program') await db.query("insert into programs values($1,'other')",[nextProgram]);
      await db.query(`insert into program_enrollments(id,user_id,student_id,program_id,status)
        values($1,$2,$2,$3,'active')`,[next,nextUser,nextProgram]);
      const unrelated = mode==='unrelated-prior'?randomUUID():null;
      if(unrelated) {
        await db.query("insert into program_enrollments(id,user_id,program_id,status) values($1,$2,$3,'pending')",[unrelated,randomUUID(),program]);
        await db.query('update crm_leads set enrollment_id=$1 where id=$2',[unrelated,original.id]);
      }
      await db.query('update applications set enrollment_id=$1 where id=$2',[next,s.app]);
      const rows=await leadsFor(s);
      assert.equal(rows.length,1);
      assert.equal(rows[0].id,original.id);
      assert.equal(rows[0].enrollment_id, mode==='verified'?next:(unrelated??s.enrollment),mode);
    }
  });
  await t.test('a stale worker cannot transfer a lead after its prior application acquires an enrollment', async () => {
    for (const priorEnrolled of [true,false]) {
      const prior=await fixture('active','submitted');
      await db.query('update applications set enrollment_id=null where id=$1',[prior.app]);
      await insertLead(prior);
      const next=randomUUID();
      await db.query(`insert into applications(id,status,email,user_id) values($1,'submitted',$2,$3)`,[next,prior.email,prior.user]);
      if(priorEnrolled) {
        await db.query("update applications set enrollment_id=$1,status='approved' where id=$2",[prior.enrollment,prior.app]);
        await assert.rejects(db.query('update crm_leads set application_id=$1 where id=$2',[next,prior.lead]),error=>error.code==='40001');
        assertConverted(await read(prior),prior);
      } else {
        await db.query('update crm_leads set application_id=$1 where id=$2',[next,prior.lead]);
        assert.equal((await read(prior)).application_id,next);
      }
    }
  });
  await t.test('explicit duplicate child only hands an eligible unconverted lead to the verified original', async () => {
    for(const mode of ['declared','late-child-link','late-lead','undeclared','different-user','different-program','own-enrollment','terminal-lead']) {
      const s=await fixture('active','submitted');
      const child=randomUUID(), childContact=mode==='different-user'?randomUUID():s.user;
      const childProgram=mode==='different-program'?randomUUID():null;
      if (childProgram) await db.query("insert into programs values($1,'different')",[childProgram]);
      await db.query(`insert into applications(id,status,email,user_id,program_id,enrollment_id,duplicate_of_application_id)
        values($1,'submitted',$2,$3,$4,$5,$6)`,
        [child,s.email,childContact,childProgram,mode==='own-enrollment'?s.enrollment:null,
          ['undeclared','late-child-link'].includes(mode)?null:s.app]);
      if(mode==='late-lead') {
        // A historical original without a lead can receive an intake event against its explicitly marked duplicate.
        await db.query("update applications set status='enrolled' where id=$1",[s.app]);
        await db.query('delete from crm_leads where application_id=$1',[s.app]);
      }
      await insertLead({...s,app:child},{profile:s.user});
      if(mode==='terminal-lead') await db.query("update crm_leads set stage='lost',status='closed' where id=$1",[s.lead]);
      if(mode!=='late-lead') await db.query("update applications set status='enrolled' where id=$1",[s.app]);
      if(mode==='late-child-link') await db.query('update applications set duplicate_of_application_id=$1 where id=$2',[s.app,child]);
      if(['declared','late-child-link','late-lead'].includes(mode)) assertConverted(await read(s),s);
      else {
        assert.equal((await read(s)).application_id,child,mode);
        assert.equal((await leadsFor(s)).length,0,mode);
      }
    }
  });
  await t.test('a mismatch, withdrawn status, duplicate, or revocation cannot supply conversion evidence', async () => {
    for (const reason of ['wrong-program','wrong-profile','wrong-email','profile-email','split-identity','withdrawn','revoked','duplicate']) {
      const s = await fixture('active','submitted');
      const other = randomUUID();
      await db.query('insert into profiles values ($1,$2)',[other,other+'@example.invalid']);
      if(reason==='profile-email') await db.query('update profiles set email=$1 where id=$2',[other+'@example.invalid',s.user]);
      if(reason==='split-identity') await db.query('update program_enrollments set student_id=$1 where id=$2',[other,s.enrollment]);
      if(reason==='withdrawn') await db.query("update program_enrollments set enrollment_state='withdrawn' where id=$1",[s.enrollment]);
      if(reason==='revoked') await db.query('update applications set revoked_at=now() where id=$1',[s.app]);
      if(reason==='duplicate') await db.query('update applications set duplicate_of_application_id=$1 where id=$2',[legacy.app,s.app]);
      await insertLead(s, {slug:reason==='wrong-program'?'another-program':undefined,
        profile:reason==='wrong-profile'?other:undefined,email:reason==='wrong-email'?other+'@example.invalid':undefined});
      await db.query("update applications set status='enrolled' where id=$1",[s.app]);
      assert.equal((await read(s)).stage,'application_received',reason);
      assert.equal((await leadsFor(s)).length,1,reason);
    }
    const s=await fixture('inactive','submitted');
    await db.query("update program_enrollments set enrollment_state='withdrawn' where id=$1",[s.enrollment]);
    await db.query("update applications set status='enrolled' where id=$1",[s.app]);
    assert.equal((await leadsFor(s)).length,0);
  });
});
