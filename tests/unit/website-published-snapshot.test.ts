import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
    create table public.user_websites(id uuid primary key,subdomain text unique,site_name text,site_config jsonb,is_published boolean,status text,updated_at timestamptz);
    create table public.website_revisions(id uuid primary key default gen_random_uuid(),website_id uuid,user_id uuid not null,site_name text,subdomain text,site_config jsonb,is_published boolean,reason text);`);
  await db.query("insert into public.user_websites values($1,'live-domain','Live title',$2,true,'published','2026-11-29T00:00:00Z')", [siteId,JSON.stringify(published)]);
  await db.exec(readFileSync('supabase/migrations/20261116201202_website_builder_atomic_edits.sql', 'utf8'));
  await db.exec(migration);
});
afterAll(async () => { await db?.close(); });
describe.sequential('database-owned published website snapshots', () => {
  it('backfills the currently live content and public address', async () => {
    expect(await snapshot()).toMatchObject({ subdomain:'live-domain',site_name:'Live title',site_config:published });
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
  it('denies client reads/writes of published snapshots and direct RPC calls', async () => {
    await db.exec('set role authenticated');
    await expect(db.query('select * from public.website_publications')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('update public.website_publications set site_name=\'Forged\'')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('select public.save_website_builder_site($1,$2,null,\'Forged\',\'forged\',\'{}\',true,\'publish\')',[siteId,actorId])).rejects.toMatchObject({code:'42501'});
    await db.exec('reset role');
  });
});
