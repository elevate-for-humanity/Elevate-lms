// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
let db: PGlite;
const actor='11111111-1111-4111-8111-111111111111', tenant='22222222-2222-4222-8222-222222222222', org='33333333-3333-4333-8333-333333333333';
const course='44444444-4444-4444-8444-444444444444', moduleId='55555555-5555-4555-8555-555555555555', lesson='66666666-6666-4666-8666-666666666666', other='77777777-7777-4777-8777-777777777777';
const schema=`CREATE SCHEMA auth; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT coalesce(current_setting('request.jwt.claim.role',true),'service_role') $$;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE organizations(id uuid primary key,tenant_id uuid);
CREATE TABLE tenant_memberships(tenant_id uuid,user_id uuid,role text);
CREATE TABLE tenant_members(tenant_id uuid,user_id uuid,status text,tenant_role text);
CREATE TABLE courses(id uuid primary key,slug text,title text,description text,created_by uuid,org_id uuid,status text default 'draft',is_active boolean default true,metadata jsonb,version int default 1,review_status text default 'draft',published_at timestamptz,updated_at timestamptz default now(),submitted_for_review_at timestamptz,submitted_by uuid,reviewed_at timestamptz,reviewed_by uuid,review_notes text);
CREATE TABLE course_modules(id uuid primary key,course_id uuid references courses,org_id uuid,title text,slug text,order_index int,is_published boolean,is_draft boolean,updated_at timestamptz);
CREATE TABLE course_lessons(id uuid primary key,course_id uuid references courses,module_id uuid references course_modules,org_id uuid,title text,slug text,order_index int,content jsonb,learning_objectives jsonb,duration_minutes int,status text,is_published boolean,approved boolean,lesson_type text,updated_at timestamptz);`;
beforeAll(async()=>{db=new PGlite();await db.exec(schema);await db.exec(readFileSync('supabase/migrations/20261129220925_customer_course_draft_editor.sql','utf8'));});
afterAll(async()=>{await db.close();});
beforeEach(async()=>{await db.exec('TRUNCATE course_lessons,course_modules,courses,tenant_memberships,tenant_members,organizations CASCADE;');await db.query('INSERT INTO organizations VALUES($1,$2)',[org,tenant]);await db.query('INSERT INTO tenant_memberships VALUES($1,$2,$3)',[tenant,actor,'owner']);});
async function save(command:Record<string,unknown>,user=actor,organization=org){return (await db.query<{result:any}>('SELECT public.save_customer_course_draft($1,$2,$3,$4) AS result',[user,tenant,organization,command])).rows[0].result;}
async function create(){return save({action:'create-course',id:course,title:'Customer course',description:'Teaching draft'});}
async function addModule(version=1,id=moduleId){return save({action:'save-module',courseId:course,version,id,title:'Module',orderIndex:0});}
async function addLesson(version=2,text='A complete lesson',objectives=['Demonstrate the skill']){return save({action:'save-lesson',courseId:course,version,id:lesson,moduleId,title:'Lesson',orderIndex:0,text,objectives,durationMinutes:10});}
it('creates, saves, reloads and submits a private customer course using canonical tables',async()=>{
 await create();await addModule();await addLesson();
 const row=(await db.query<any>('SELECT * FROM courses WHERE id=$1',[course])).rows[0];expect(row).toMatchObject({created_by:actor,org_id:org,status:'draft',is_active:false,version:3});
 expect((await db.query<any>('SELECT content,is_published,approved FROM course_lessons')).rows[0]).toEqual({content:{text:'A complete lesson'},is_published:false,approved:false});
 await save({action:'submit-review',courseId:course,version:3});
 expect((await db.query<any>('SELECT review_status,submitted_by,status,is_active FROM courses')).rows[0]).toEqual({review_status:'in_review',submitted_by:actor,status:'draft',is_active:false});
 await expect(addLesson(4)).rejects.toThrow('Only unsubmitted drafts');
});
it('makes course creation retries idempotent without overwriting saved work',async()=>{await create();await addModule();await create();expect((await db.query<any>('SELECT count(*)::int AS n,max(version) AS v FROM courses')).rows[0]).toEqual({n:1,v:2});});
it('rejects a stale revision before changing a lesson or course',async()=>{await create();await addModule();await expect(addLesson(1)).rejects.toThrow('Draft revision changed');expect((await db.query<any>('SELECT count(*)::int AS n FROM course_lessons')).rows[0].n).toBe(0);});
it('denies another customer even when both own the same subscribed workspace',async()=>{await create();await db.query('INSERT INTO tenant_memberships VALUES($1,$2,$3)',[tenant,other,'owner']);await expect(save({action:'save-course',courseId:course,version:1,title:'Hijacked'},other)).rejects.toThrow('Customer course not found');});
it('rejects organization spoofing and ordinary tenant members',async()=>{await expect(save({action:'create-course',id:course,title:'x'},actor,other)).rejects.toThrow('Workspace author required');await db.exec("UPDATE tenant_memberships SET role='member'");await expect(create()).rejects.toThrow('Workspace author required');});
it('cannot adopt a school course or access a foreign module',async()=>{await db.query("INSERT INTO courses(id,title,slug,created_by,org_id) VALUES($1,'school','school',$2,$3)",[course,actor,org]);await expect(create()).rejects.toThrow('Customer course not found');});
it('rejects moving an existing lesson to a foreign module',async()=>{await create();await addModule();await db.query("INSERT INTO course_modules(id,course_id,org_id,title) VALUES($1,$2,$3,'Foreign org')",[other,course,other]);await expect(save({action:'save-lesson',courseId:course,version:2,id:lesson,moduleId:other,title:'Bad',text:'x',objectives:['x'],durationMinutes:5,orderIndex:0})).rejects.toThrow('Lesson or module belongs to another course');});
it('blocks incomplete courses from review without claiming publication',async()=>{await create();await expect(save({action:'submit-review',courseId:course,version:1})).rejects.toThrow('Complete lesson content');await addModule();await addLesson(2,'',[]);await expect(save({action:'submit-review',courseId:course,version:3})).rejects.toThrow('Complete lesson content');});
it('does not accept publish or approval actions',async()=>{await create();await expect(save({action:'publish',courseId:course,version:1})).rejects.toThrow('Unsupported draft action');});
it('does not expose the save RPC to authenticated or anonymous clients',async()=>{for(const role of ['anon','authenticated']){expect((await db.query<any>('SELECT has_function_privilege($1,$2,$3) AS allowed',[role,'public.save_customer_course_draft(uuid,uuid,uuid,jsonb)','EXECUTE'])).rows[0].allowed).toBe(false);}});

it('cannot resurrect a revoked current membership from legacy owner access',async()=>{await db.query('INSERT INTO tenant_members VALUES($1,$2,$3,$4)',[tenant,actor,'revoked','owner']);await expect(create()).rejects.toThrow('Workspace author required');});
