import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const sql = name => readFileSync(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
const repair = sql('20261203101851_active_workbook_sections_independent_of_lesson_release.sql');
const uid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('complete active workbook access retains PostgreSQL enrollment, purchase, answer and lesson isolation', async t => {
 const db = new PGlite();
 try {
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
   CREATE SCHEMA auth; CREATE SCHEMA rpc_private; CREATE SCHEMA security_private;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   CREATE FUNCTION security_private.privileged_session_mfa_satisfied() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
   CREATE FUNCTION rpc_private.paced_lesson_access(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
   GRANT USAGE ON SCHEMA auth,rpc_private,security_private TO authenticated,anon,service_role;
   CREATE TABLE auth.users(id uuid PRIMARY KEY);
   CREATE TABLE public.programs(id uuid PRIMARY KEY);
   CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text);
   CREATE TABLE public.program_enrollments(user_id uuid,student_id uuid,program_id uuid,status text,revoked_at timestamptz);
   CREATE TABLE public.courses(id uuid PRIMARY KEY,is_active boolean);
   CREATE TABLE public.course_lessons(id uuid PRIMARY KEY,course_id uuid,is_published boolean,status text);
   CREATE TABLE public.products(id uuid PRIMARY KEY,slug text);
   CREATE TABLE public.user_entitlements(user_id uuid,product_id uuid,status text,revoked_at timestamptz);
   CREATE TABLE public.store_orders(user_id uuid,status text,items jsonb);
   INSERT INTO auth.users VALUES('${uid(1)}'),('${uid(2)}');
   INSERT INTO public.profiles VALUES('${uid(1)}','student'),('${uid(2)}','student');
   INSERT INTO public.programs VALUES('${uid(10)}'),('${uid(11)}');
   INSERT INTO public.program_enrollments VALUES('${uid(1)}',null,'${uid(10)}','active',null);
   INSERT INTO public.courses VALUES('${uid(20)}',true);
   INSERT INTO public.course_lessons VALUES('${uid(21)}','${uid(20)}',true,'published'),('${uid(22)}','${uid(20)}',false,'draft');
   ALTER TABLE public.program_enrollments ENABLE ROW LEVEL SECURITY;
   CREATE POLICY own_enrollment ON public.program_enrollments FOR SELECT TO authenticated USING(coalesce(user_id,student_id)=auth.uid());
   ALTER TABLE public.course_lessons ENABLE ROW LEVEL SECURITY;
   CREATE POLICY published_lesson ON public.course_lessons FOR SELECT TO authenticated USING(is_published AND status='published');
   GRANT SELECT ON public.program_enrollments,public.course_lessons,public.profiles TO authenticated;
  `);
  await db.exec(sql('20261028003222_digital_workbook_account_saves.sql'));
  const purchase = sql('20261028022303_store_workbook_purchase_access.sql');
  await db.exec(purchase.slice(0,purchase.indexOf('-- Existing workbook content')));
  await db.exec(sql('20261028213902_workbook_course_companion_access.sql'));
  await db.exec(`
   INSERT INTO public.digital_workbooks(id,slug,title,program_id,cover_image,source_library_id,is_active) VALUES
   ('${uid(30)}','assigned','Assigned','${uid(10)}','cover','qa',true),
   ('${uid(31)}','unassigned','Unassigned','${uid(11)}','cover','qa',true),
   ('${uid(32)}','inactive','Inactive','${uid(10)}','cover','qa',false);
   INSERT INTO public.digital_workbook_sections(id,workbook_id,section_number,title,unit,pdf_page,prompts,lesson_id) VALUES
   ('${uid(40)}','${uid(30)}',1,'Published link','Study',1,'["a","b","c"]','${uid(21)}'),
   ('${uid(41)}','${uid(30)}',2,'Draft link','Study',2,'["a","b","c"]','${uid(22)}'),
   ('${uid(42)}','${uid(30)}',3,'Unlinked','Study',3,'["a","b","c"]',null),
   ('${uid(43)}','${uid(31)}',1,'Other program','Study',1,'["a","b","c"]','${uid(22)}'),
   ('${uid(44)}','${uid(32)}',1,'Inactive book','Study',1,'["a","b","c"]',null);
   INSERT INTO public.products VALUES('${uid(50)}','unassigned-workbook');
   INSERT INTO public.user_entitlements VALUES('${uid(2)}','${uid(50)}','active',null);
   INSERT INTO public.store_orders VALUES('${uid(2)}','pending','[{"product_id":"${uid(50)}"}]');
  `);
  async function asUser(n, action) {
   await db.exec('BEGIN; SET LOCAL ROLE authenticated');
   try {await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[uid(n)]); return await action();}
   finally {await db.exec('ROLLBACK');}
  }
  const count = async table => Number((await db.query('SELECT count(*) n FROM public.'+table)).rows[0].n);
  await t.test('reproduces missing draft-linked workbook sections before repair', async()=>{
   assert.equal(await asUser(1,()=>count('digital_workbook_sections')),2);
  });
  await db.exec(repair); await db.exec(repair);
  await t.test('enrolled reader sees every section, including draft-linked and unlinked sections', async()=>{
   assert.equal(await asUser(1,()=>count('digital_workbook_sections')),3);
   assert.equal(await asUser(1,()=>count('digital_workbooks')),1);
  });
  await t.test('draft lesson itself remains private and unchanged', async()=>{
   assert.equal(await asUser(1,()=>count('course_lessons')),1);
   assert.equal((await db.query("SELECT status FROM public.course_lessons WHERE id=$1",[uid(22)])).rows[0].status,'draft');
  });
  await t.test('pending purchase does not grant workbook access', async()=>{
   assert.equal(await asUser(2,()=>count('digital_workbook_sections')),0);
  });
  await db.exec("UPDATE public.store_orders SET status='paid'");
  await t.test('paid buyer receives only the purchased workbook, including its draft-linked section', async()=>{
   assert.equal(await asUser(2,()=>count('digital_workbook_sections')),1);
   assert.equal(await asUser(2,()=>count('digital_workbooks')),1);
  });
  await t.test('saving newly visible sections preserves private answers and optimistic locking', async()=>{
   await db.exec('BEGIN; SET LOCAL ROLE authenticated');
   try {
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[uid(1)]);
    let r=await db.query("SELECT * FROM public.save_digital_workbook_section($1,'{\"notes\":\"Private study\"}',false,0)",[uid(41)]);
    assert.equal(r.rows[0].version,1);
    r=await db.query("SELECT * FROM public.save_digital_workbook_section($1,'{\"notes\":\"Saved again\"}',false,1)",[uid(41)]);
    assert.equal(r.rows[0].version,2);
    await db.exec('SAVEPOINT stale');
    await assert.rejects(db.query("SELECT * FROM public.save_digital_workbook_section($1,'{}',false,1)",[uid(41)]),/WORKBOOK_VERSION_CONFLICT/);
    await db.exec('ROLLBACK TO SAVEPOINT stale');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[uid(2)]);
    assert.equal(await count('digital_workbook_responses'),0);
   } finally {await db.exec('ROLLBACK');}
  });
  await db.exec("UPDATE public.user_entitlements SET revoked_at=now()");
  await t.test('revocation removes purchase access and anonymous reads stay denied', async()=>{
   assert.equal(await asUser(2,()=>count('digital_workbook_sections')),0);
   await db.exec('BEGIN; SET LOCAL ROLE anon');
   try {await assert.rejects(count('digital_workbook_sections'),/permission denied/);}
   finally {await db.exec('ROLLBACK');}
  });
  await db.exec("UPDATE public.program_enrollments SET revoked_at=now()");
  await t.test('revoked enrollment no longer exposes any sections', async()=>{
   assert.equal(await asUser(1,()=>count('digital_workbook_sections')),0);
  });
 } finally {await db.close();}
});
