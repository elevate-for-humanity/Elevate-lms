import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const migration=await readFile(new URL('../../supabase/migrations/20261208120436_protect_instructor_curriculum_signature_receipts.sql',import.meta.url),'utf8');
test('installed instructor policies preserve server receipts and ordinary self-service agreements',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
   CREATE TABLE license_agreement_acceptances(id int PRIMARY KEY,agreement_type text,signature text);
   ALTER TABLE license_agreement_acceptances ENABLE ROW LEVEL SECURITY;
   GRANT SELECT,INSERT,UPDATE,DELETE ON license_agreement_acceptances TO authenticated,anon;
   CREATE POLICY self_service ON license_agreement_acceptances FOR ALL TO authenticated USING(true) WITH CHECK(true);
   INSERT INTO license_agreement_acceptances VALUES(1,'instructor_curriculum_ip','original');`);
  await db.exec(migration);
  await db.exec('SET ROLE authenticated');
  await assert.rejects(db.exec("INSERT INTO license_agreement_acceptances VALUES(2,'instructor_curriculum_ip','forged')"),/row-level security/);
  await db.exec("UPDATE license_agreement_acceptances SET signature='changed' WHERE id=1; DELETE FROM license_agreement_acceptances WHERE id=1;");
  assert.deepEqual((await db.query('SELECT * FROM license_agreement_acceptances WHERE id=1')).rows,[{id:1,agreement_type:'instructor_curriculum_ip',signature:'original'}]);
  await db.exec("INSERT INTO license_agreement_acceptances VALUES(3,'enrollment','self-service'); UPDATE license_agreement_acceptances SET signature='updated' WHERE id=3");
  assert.equal((await db.query('SELECT signature FROM license_agreement_acceptances WHERE id=3')).rows[0].signature,'updated');
  await assert.rejects(db.exec("UPDATE license_agreement_acceptances SET agreement_type='instructor_curriculum_ip' WHERE id=3"),/row-level security/);
  await db.exec('DELETE FROM license_agreement_acceptances WHERE id=3; RESET ROLE');
  assert.equal((await db.query('SELECT count(*)::int n FROM license_agreement_acceptances')).rows[0].n,1);
 } finally {await db.close();}
});
