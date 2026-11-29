import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {beforeAll,afterAll,it,expect} from 'vitest';
let db:PGlite;
const owner='00000000-0000-4000-8000-000000000002';
const site='00000000-0000-4000-8000-000000000001';
const config={homepage:{heroTitle:'Generated private'},branding:{primaryColor:'#123456'}};
async function state(){return (await db.query<any>('select *,updated_at::text as updated_at from public.user_websites where id=$1',[site])).rows[0];}
async function commit(request:string,operation='initial_site_generation',charge=true,id:string|null=site,expected?:string){
 const row=await state();
 return db.query<any>('select public.commit_website_builder_draft($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as receipt',[request,owner,id,id?(expected??row.updated_at):null,'Generated','starter',JSON.stringify(config),'enterprise',operation,charge]);
}
beforeAll(async()=>{
 db=new PGlite();
 await db.exec(readFileSync('tests/database/fixtures/website-builder-atomic.sql','utf8'));
 await db.exec(`alter table public.user_websites alter column id set default gen_random_uuid();
 alter table public.user_websites add column template_id text,add column status text default 'draft';
 alter table public.website_revisions alter column user_id set not null;
 update public.user_websites set is_published=true,status='published',site_config='{"homepage":{"heroTitle":"Existing live"},"branding":{"primaryColor":"#123456"}}';
 update public.user_app_credit_wallets set balance=180;`);
 await db.exec(readFileSync('supabase/migrations/20261116201202_website_builder_atomic_edits.sql','utf8'));
 await db.exec(readFileSync('supabase/migrations/20261129131432_isolate_website_published_snapshots.sql','utf8'));
});
afterAll(async()=>{await db.close();});
it('generates into an existing live website without changing its publication, billing once',async()=>{
 const request='10000000-0000-4000-8000-000000000001';
 const live=(await db.query<any>('select * from public.website_publications where website_id=$1',[site])).rows[0];
 const token=(await state()).updated_at;
 const result=await commit(request);
 expect((await commit(request,'initial_site_generation',true,site,token)).rows[0].receipt).toEqual(result.rows[0].receipt);
 expect((await state())).toMatchObject({is_published:true,status:'published',site_config:config});
 expect((await db.query<any>('select * from public.website_publications where website_id=$1',[site])).rows[0]).toEqual(live);
 expect(result.rows[0].receipt.creditsCharged).toBe(60);
 // Retry uses the original request token as the production client does.
 const receipt=(await db.query<any>('select * from public.website_builder_edit_commits where request_id=$1',[request])).rows[0];
 expect(receipt.result).toEqual(result.rows[0].receipt);
 expect((await db.query<any>('select balance from public.user_app_credit_wallets')).rows[0].balance).toBe(120);
 expect((await db.query('select * from public.user_app_credit_ledger')).rows).toHaveLength(1);
});
it('imports into an existing draft while preserving explicit offline state and charging no credits',async()=>{
 await db.query('select public.save_website_builder_site($1,$2,$3,$4,$5,$6,false,\'unpublish\')',[site,owner,(await state()).updated_at,'Private','unchanged',JSON.stringify(config)]);
 await commit('10000000-0000-4000-8000-000000000002','import',false);
 expect(await state()).toMatchObject({is_published:false,status:'draft',site_config:config});
 expect((await db.query<any>('select balance from public.user_app_credit_wallets')).rows[0].balance).toBe(120);
});
it('creates new generated sites privately with no publication snapshot',async()=>{
 const result=await commit('10000000-0000-4000-8000-000000000003','initial_site_generation',true,null);
 const created=result.rows[0].receipt.website.id;
 expect(result.rows[0].receipt.website.is_published).toBe(false);
 expect((await db.query('select * from public.website_publications where website_id=$1',[created])).rows).toHaveLength(0);
});
it('rolls back credit debit and rollback revision if generation fails after charging',async()=>{
 await db.exec("alter table public.user_websites add constraint reject_generation check (site_name <> 'Generated') not valid");
 const before=(await db.query('select * from public.website_revisions')).rows.length;
 const ledger=(await db.query('select * from public.user_app_credit_ledger')).rows.length;
 await expect(commit('10000000-0000-4000-8000-000000000004')).rejects.toMatchObject({code:'23514'});
 expect((await db.query<any>('select balance from public.user_app_credit_wallets')).rows[0].balance).toBe(60);
 expect((await db.query('select * from public.user_app_credit_ledger')).rows).toHaveLength(ledger);
 expect((await db.query('select * from public.website_revisions')).rows).toHaveLength(before);
 expect((await db.query('select * from public.website_builder_edit_commits where request_id=$1',['10000000-0000-4000-8000-000000000004'])).rows).toHaveLength(0);
});

it('counts explicitly authored interview-incomplete drafts against the plan before charging',async()=>{
 await db.exec('alter table public.user_websites drop constraint reject_generation');
 await db.query("update public.user_websites set site_config=$1 where user_id=$2",[JSON.stringify({...config,meta:{parisInterviewCompleted:false,customerAuthoredAt:'2026-11-29T00:00:00Z'}}),owner]);
 await expect(db.query('select public.commit_website_builder_draft($1,$2,null,null,$3,$4,$5,$6,$7,true)',['10000000-0000-4000-8000-000000000005',owner,'Another','starter',JSON.stringify(config),'starter','initial_site_generation'])).rejects.toMatchObject({code:'P0409'});
 expect((await db.query<any>('select balance from public.user_app_credit_wallets')).rows[0].balance).toBe(60);
});

it('accepts authorized manual imports without falsifying interview completion',async()=>{
 const manual={...config,meta:{parisInterviewCompleted:false,customerAuthoredAt:'2026-11-29T00:00:00Z'}};
 const args=['10000000-0000-4000-8000-000000000006',owner,'Manual','starter',JSON.stringify(manual),'enterprise'];
 const sql='select public.commit_website_builder_draft($1,$2,null,null,$3,$4,$5,$6,$7,false) as receipt';
 const result=await db.query<any>(sql,[...args,'import']);
 const id=result.rows[0].receipt.website.id;
 expect((await db.query<any>('select site_config,is_published from public.user_websites where id=$1',[id])).rows[0]).toEqual({site_config:manual,is_published:false});
 await expect(db.query(sql,['10000000-0000-4000-8000-000000000007',...args.slice(1),'initial_site_generation'])).rejects.toMatchObject({code:'22023'});
 const unmarked={...config,meta:{parisInterviewCompleted:false}};
 await expect(db.query(sql,['10000000-0000-4000-8000-000000000008',owner,'Manual','starter',JSON.stringify(unmarked),'enterprise','import'])).rejects.toMatchObject({code:'22023'});
});
