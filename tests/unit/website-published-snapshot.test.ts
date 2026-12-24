import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reviewedFunctionBodies, stateQuery, validateReviewedSchema } from '../../scripts/supabase/reviewed-stabilization-migrations.mjs';

const migration = readFileSync('supabase/migrations/20261129131432_isolate_website_published_snapshots.sql', 'utf8');
const siteId = '11111111-1111-4111-8111-111111111111';
const actorId = '22222222-2222-4222-8222-222222222222';
const published = { homepage: { heroTitle: 'Live original' }, branding: { primaryColor: '#123456' } };
let db: PGlite;
async function row() { return (await db.query<any>('select * from public.user_websites where id=$1', [siteId])).rows[0]; }
async function snapshot() { return (await db.query<any>('select * from public.website_publications where website_id=$1', [siteId])).rows[0]; }
async function save(config: unknown, publish: boolean | null, expected?: string, name = 'Draft title', subdomain = 'draft-domain') {
  const site = await row();
  return db.query('select public.save_website_builder_site($1,$2,$3,$4,$5,$6,$7,$8) as result', [siteId,actorId,expected ?? site.updated_at,name,subdomain,JSON.stringify(config),publish,publish === true ? 'publish' : publish === false ? 'unpublish' : 'save']);
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.user_websites(id uuid primary key,user_id uuid,template_id text,subdomain text unique,site_name text,site_config jsonb,is_published boolean,status text,updated_at timestamptz);
    create table public.programs(id uuid,slug text,price numeric,tuition numeric,total_cost numeric,is_free boolean,published boolean,is_active boolean);
    create table public.website_revisions(id uuid primary key default gen_random_uuid(),website_id uuid,user_id uuid not null,site_name text,subdomain text,site_config jsonb,is_published boolean,reason text);`);
  await db.query("insert into public.user_websites values($1,null,null,'live-domain','Live title',$2,true,'published','2026-11-29T00:00:00Z')", [siteId,JSON.stringify(published)]);
  await db.exec(readFileSync('supabase/migrations/20261116201202_website_builder_atomic_edits.sql', 'utf8'));
  await db.exec(migration);
}, 60_000);
afterAll(async () => { await db?.close(); });
describe.sequential('database-owned published website snapshots', () => {
  it('backfills the currently live content and public address', async () => {
    expect(await snapshot()).toMatchObject({ subdomain:'live-domain',site_name:'Live title',site_config:published });
  });
  it('reads the exact installed function bodies using the production schema receipt expression', async () => {
    for (const [name,hash] of Object.entries(reviewedFunctionBodies)) {
      const actual=await db.query<any>("select encode(sha256(convert_to(prosrc,'UTF8')),'hex') as hash from pg_proc where proname=$1",[name]);
      expect(actual.rows).toHaveLength(1);
      expect(actual.rows[0].hash).toBe(hash);
    }
    const actual=await db.query<any>(stateQuery);
    expect(() => validateReviewedSchema(actual.rows[0].reviewed_release_state,0)).not.toThrow();
  });
  it('keeps draft save, draft rename and draft address changes private', async () => {
    await save({ ...published, homepage:{heroTitle:'Unpublished edit'},meta:{publishedSnapshot:{homepage:{heroTitle:'Forged live'}}} },null);
    expect((await row()).site_config.homepage.heroTitle).toBe('Unpublished edit');
    expect(await snapshot()).toMatchObject({ subdomain:'live-domain',site_name:'Live title',site_config:published });
    expect((await row()).is_published).toBe(true);
  });
  it('publishes the exact proposed config atomically with the draft and a rollback', async () => {
    const config={ ...published,homepage:{heroTitle:'Approved new content'} };
    await save(config,true);
    expect(await snapshot()).toMatchObject({subdomain:'draft-domain',site_name:'Draft title',site_config:config});
    expect((await row()).site_config).toEqual(config);
    const revisions=await db.query('select * from public.website_revisions');
    expect(revisions.rows).toHaveLength(2);
  });
  it('rejects stale validation tokens without writing snapshot, draft or revision', async () => {
    const before=await snapshot();
    await expect(save(published,true,'2026-11-29T00:00:00Z')).rejects.toMatchObject({code:'P0409'});
    expect(await snapshot()).toEqual(before);
    expect((await db.query('select * from public.website_revisions')).rows).toHaveLength(2);
  });
  it('unpublishes explicitly and later draft/PARIS-style saves cannot republish', async () => {
    await save(published,false);
    const live=await snapshot();
    const beforeParis=await row();
    await db.query('select public.commit_website_builder_paris_edit($1,$2,$3,$4,$5,$6,false)', ['33333333-3333-4333-8333-333333333333',siteId,actorId,beforeParis.updated_at,'PARIS draft',JSON.stringify({homepage:{heroTitle:'PARIS draft'}})]);
    await save(published,null);
    expect((await row()).is_published).toBe(false);
    expect(await snapshot()).toEqual(live);
  });
  it('rolls back snapshot and revision when the final row update fails', async () => {
    await db.exec("alter table public.user_websites add constraint test_reject_title check (site_name <> 'Rejected')");
    const live=await snapshot(); const before=await row();
    const count=(await db.query('select * from public.website_revisions')).rows.length;
    await expect(save(published,true,undefined,'Rejected')).rejects.toMatchObject({code:'23514'});
    expect(await snapshot()).toEqual(live);expect(await row()).toEqual(before);
    expect((await db.query('select * from public.website_revisions')).rows).toHaveLength(count);
  });
  it('preserves non-null audit actors and rejects the retired system publication operation', async () => {
    const site=await row();
    for (const reason of ['save','publish','unpublish','restore','provision']) {
      await expect(db.query('select public.save_website_builder_site($1,null,$2,$3,$4,$5,null,$6)', [siteId,site.updated_at,'Business','draft-domain',JSON.stringify(published),reason])).rejects.toMatchObject({code:'22023'});
    }
    await expect(db.query("select public.save_website_builder_site($1,$2,$3,$4,$5,$6,true,'provision')", [siteId,actorId,site.updated_at,'Business','draft-domain',JSON.stringify(published)])).rejects.toMatchObject({code:'22023'});
    const actorColumn=await db.query<any>("select is_nullable from information_schema.columns where table_schema='public' and table_name='website_revisions' and column_name='user_id'");
    expect(actorColumn.rows[0].is_nullable).toBe('NO');
  });
  it('rejects legacy publish, unpublish and published inserts without acknowledging a lost publication', async () => {
    const before=await row(); const live=await snapshot();
    for (const flag of [true,false]) {
      await expect(db.query("update public.user_websites set site_config=$1,is_published=$2,status=$3 where id=$4",
        [JSON.stringify(published),flag,flag?'published':'draft',siteId])).rejects.toMatchObject({code:'55000'});
      expect(await row()).toEqual(before); expect(await snapshot()).toEqual(live);
    }
    const inserted='44444444-4444-4444-8444-444444444444';
    await expect(db.query("insert into public.user_websites values($1,null,null,'legacy-insert','Legacy insert',$2,true,'published',now())",
      [inserted,JSON.stringify(published)])).rejects.toMatchObject({code:'55000'});
    expect((await db.query('select id from public.user_websites where id=$1',[inserted])).rows).toHaveLength(0);
    await db.query("insert into public.user_websites values($1,null,null,'private-insert','Private draft',$2,false,'draft',now())",
      [inserted,JSON.stringify(published)]);
    expect((await db.query('select website_id from public.website_publications where website_id=$1',[inserted])).rows).toHaveLength(0);
  });
  it('rejects actual old revision-restore writes while preserving new draft restore and explicit Publish', async () => {
    await save(published,true); const before=await row(); const live=await snapshot();
    // The old handler restores is_published and status alongside the configuration.
    // These writes cannot be inferred to mean Publish, even when the flag is true.
    for (const flag of [true,false]) {
      await expect(db.query("update public.user_websites set site_name=$1,subdomain=$2,site_config=$3,is_published=$4,status=$5,updated_at=now() where id=$6 and updated_at=$7",
        ['Restored title','restored-address',JSON.stringify({...published,homepage:{heroTitle:'Restored revision'}}),flag,flag?'published':'draft',siteId,before.updated_at])).rejects.toMatchObject({code:'55000'});
      expect(await row()).toEqual(before); expect(await snapshot()).toEqual(live);
    }
    await db.query("select public.save_website_builder_site($1,$2,$3,$4,$5,$6,null,'restore')",
      [siteId,actorId,before.updated_at,'Restored private','restored-private',JSON.stringify({...published,homepage:{heroTitle:'Restored private'}})]);
    expect((await row()).site_config.homepage.heroTitle).toBe('Restored private');
    expect(await snapshot()).toEqual(live);
    await save({...published,homepage:{heroTitle:'Explicit approved publish'}},true);
    expect((await snapshot()).site_config.homepage.heroTitle).toBe('Explicit approved publish');
    expect((await db.query<any>("select current_setting('elevate.website_publication_write',true) as marker")).rows[0].marker||'').toBe('');
    const finalLive=await snapshot();
    await db.query("update public.user_websites set site_config=$1 where id=$2",[JSON.stringify({homepage:{heroTitle:'Old draft save'}}),siteId]);
    expect(await snapshot()).toEqual(finalLive);
  });
  it('never grants an untrusted database role publication authority through the internal marker', async () => {
    await db.exec('grant select,update on public.user_websites to authenticated; set role authenticated');
    await db.query("select set_config('elevate.website_publication_write',$1,false)",[siteId]);
    await expect(db.query('update public.user_websites set is_published=false where id=$1',[siteId])).rejects.toMatchObject({code:'42501'});
    await db.exec('reset role');
    await db.query("select set_config('elevate.website_publication_write','',false)");
    const before=await row();
    await expect(db.query("select public.save_website_builder_site($1,$2,$3,$4,$5,$6,true,'restore')",
      [siteId,actorId,before.updated_at,'Invalid restore','draft-domain',JSON.stringify(published)])).rejects.toMatchObject({code:'22023'});
  });
  it('denies client reads/writes of published snapshots and direct RPC calls', async () => {
    await db.exec('set role authenticated');
    await expect(db.query('select * from public.website_publications')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('update public.website_publications set site_name=\'Forged\'')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('select public.save_website_builder_site($1,$2,null,\'Forged\',\'forged\',\'{}\',true,\'publish\')',[siteId,actorId])).rejects.toMatchObject({code:'42501'});
    await db.exec('reset role');
  });
  it('reconciles the old QA schema forward without rewriting live snapshots or draft data', async () => {
    const live=await snapshot(); const draft=await row();
    await db.exec(`create schema private; create table private.qa_environment_identity(project_ref text);
      insert into private.qa_environment_identity values('isdgjcdabhxxozarmxta');
      drop trigger guard_website_publication_insert on public.user_websites;
      drop trigger guard_website_publication_update on public.user_websites;
      drop function public.guard_website_publication_cutover();
      alter table public.website_revisions alter column user_id drop not null;`);
    await db.exec(readFileSync('scripts/qa/migrations/20261129155407_qa_require_website_publication_actor.sql','utf8'));
    expect(await snapshot()).toEqual(live); expect(await row()).toEqual(draft);
    const actual=await db.query<any>(stateQuery);
    expect(() => validateReviewedSchema(actual.rows[0].reviewed_release_state,0)).not.toThrow();
    await expect(db.query('update public.user_websites set is_published=true where id=$1',[siteId])).rejects.toMatchObject({code:'55000'});
  });
});
