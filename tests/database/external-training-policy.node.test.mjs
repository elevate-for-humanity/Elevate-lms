import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

test('retirement preserves both kinds of award, price, requirements and unrelated access while closing every write path', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role authenticated; create role anon; create role service_role;
      create table program_external_courses(id int primary key, partner_name text, external_url text, is_active bool, is_required bool, cost_cents int, updated_at timestamptz);
      create table external_course_completions(external_course_id int references program_external_courses on delete cascade,login_instructions text,certificate_url text);
      create table program_external_completions(external_course_id int references program_external_courses on delete cascade,proof_url text);
      create table external_modules(title text,provider text,description text,external_url text,approval_status text);
      create table external_partner_modules(title text,partner_name text,launch_url text,description text);
      create table external_course_access(provider text,provider_course_id text,activation_url text,notes text);
      insert into program_external_courses values (1,'Google / Coursera','https://example.org',true,true,19900,now()),(2,'IBM SkillsBuild','https://skillsbuild.org',true,false,0,now());
      insert into external_course_completions values (1,null,'saved');
      insert into program_external_completions values (1,'proof');
    `);
    await db.exec(readFileSync(new URL('../../supabase/migrations/20261213115438_restrict_external_training.sql',import.meta.url),'utf8'));
    const saved=await db.query('select c.is_active,c.is_required,c.cost_cents,e.certificate_url,p.proof_url from program_external_courses c join external_course_completions e on e.external_course_id=c.id join program_external_completions p on p.external_course_id=c.id');
    assert.deepEqual(saved.rows,[{is_active:false,is_required:true,cost_cents:19900,certificate_url:'saved',proof_url:'proof'}]);
    for(const query of [
      "update program_external_courses set is_active=true where id=1",
      "update program_external_courses set external_url='https://example.org/?next=%2563oursera.org' where id=2",
      "insert into external_course_access(activation_url) values ('https://cour&#115;era.org')",
      "insert into external_course_access(provider) values ('Coursera')",
      "insert into external_modules(external_url) values ('https://grow.google/certificates/ux-design/')",
      "insert into external_partner_modules(launch_url) values ('https://COURＳERA.org')",
      "update external_course_completions set login_instructions='Go to coursera.org'",
    ]) await assert.rejects(db.exec(query),/Restricted external training source/);
    await db.exec("update external_course_completions set certificate_url='renewed' where external_course_id=1");
    assert.deepEqual((await db.query('select id from program_external_courses where is_active')).rows,[{id:2}]);
  } finally {await db.close();}
});
