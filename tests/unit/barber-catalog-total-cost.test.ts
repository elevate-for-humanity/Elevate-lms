import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

it('reconciles only the observed Barber row and leaves replay, changed prices and other programs untouched', async () => {
  const db = new PGlite();
  const migration = readFileSync('supabase/migrations/20261129081500_reconcile_barber_catalog_total_cost.sql', 'utf8');
  const target = '5ff21fcb-1968-41fd-99d3-37d69a31bd5c';
  try {
    await db.exec(`create table programs(id uuid primary key, slug text, price numeric, tuition numeric,
      total_cost numeric, is_free boolean, published boolean, is_active boolean);
      insert into programs values ('${target}', 'barber-apprenticeship',4980,4980,0,false,true,true),
      ('00000000-0000-0000-0000-000000000001','other',4980,4980,0,false,true,true);`);
    await db.exec(migration);
    expect((await db.query('select total_cost from programs where id=$1', [target])).rows).toEqual([{total_cost:'4980'}]);
    expect((await db.query("select total_cost from programs where slug='other'")).rows).toEqual([{total_cost:'0'}]);
    await db.exec(migration);
    expect((await db.query('select total_cost from programs where id=$1', [target])).rows).toEqual([{total_cost:'4980'}]);
    for (const change of ["price=6000", "tuition=6000", "is_free=true", "published=false", "is_active=false", "slug='changed'"]) {
      await db.exec(`update programs set price=4980,tuition=4980,total_cost=0,is_free=false,published=true,is_active=true,slug='barber-apprenticeship' where id='${target}';
        update programs set ${change} where id='${target}';`);
      await db.exec(migration);
      expect((await db.query('select total_cost from programs where id=$1', [target])).rows).toEqual([{total_cost:'0'}]);
    }
  } finally { await db.close(); }
}, 30_000);
