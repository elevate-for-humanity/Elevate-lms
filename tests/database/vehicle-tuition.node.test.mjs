import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const migration = readFileSync(new URL('../../supabase/migrations/20261213125957_align_trade_tuition_and_course_paths.sql',import.meta.url),'utf8');

test('trade quotes change together, keep availability and preserve newer financial decisions',async()=>{
  const db = new PGlite();
  try {
    await db.exec(`create table programs(id serial, slug text unique, title text, price numeric,
      tuition numeric, total_cost numeric, duration_weeks int, estimated_weeks int, length_weeks int,
      duration_hours numeric, hours int, description text, short_description text, published boolean default true,
      is_active boolean default true, updated_at timestamptz);
      insert into programs(slug,title,price,tuition,total_cost,duration_weeks) values
        ('automotive-technician','Automotive Technician',9500,9500,8500,32),
        ('diesel-mechanic','Diesel Mechanic',9500,9500,9200,32),
        ('barber-apprenticeship','Barber Apprenticeship',4980,4980,4980,50); update programs set short_description='Repair and maintain vehicles. ASE certification and hands-on training.' where id=1;`);
    const snapshot=async()=> (await db.query('select * from programs order by id')).rows;
    const before=await snapshot();
    await db.exec(migration);
    const after=await snapshot();
    assert.deepEqual(after[2],before[2]);
    assert.match(after[0].short_description,/prepare for ASE exams/);
    assert.deepEqual(after.slice(0,2).map(r=>[+r.price,+r.tuition,+r.total_cost,r.duration_weeks,r.hours,r.published,r.is_active]),
      [[9500,9500,9500,32,320,true,true],[5500,5500,5500,12,240,true,true]]);
    await db.exec(migration);
    assert.deepEqual(await snapshot(),after);
    await db.exec("update programs set total_cost=8500 where id=1; update programs set price=5700 where id=2;");
    const amended=await snapshot();
    await assert.rejects(db.exec(migration),/changed since review/);
    assert.deepEqual(await snapshot(),amended);
  } finally {await db.close();}
});
