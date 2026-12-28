-- Read-only refresh for production-relationships.json. Public foreign keys
-- supply both constraint-name join heads and single-column join heads.
-- Review duplicate heads before saving; no schema or student data is changed.
with keys as (
  select c.relname as table_name, con.conname as head, f.relname as target
  from pg_constraint con
  join pg_class c on c.oid=con.conrelid
  join pg_namespace n on n.oid=c.relnamespace
  join pg_class f on f.oid=con.confrelid
  where con.contype='f' and n.nspname='public'
  union
  select c.relname, a.attname, f.relname
  from pg_constraint con
  join pg_class c on c.oid=con.conrelid
  join pg_namespace n on n.oid=c.relnamespace
  join pg_class f on f.oid=con.confrelid
  join pg_attribute a on a.attrelid=c.oid and a.attnum=con.conkey[1]
  where con.contype='f' and n.nspname='public' and cardinality(con.conkey)=1
), grouped as (
  select table_name, jsonb_object_agg(head,target order by head,target) as heads
  from keys group by table_name
)
select jsonb_build_object(
  'generated_at',now(),
  'source','Production pg_constraint read-only metadata; public foreign keys',
  'tables',jsonb_object_agg(table_name,heads order by table_name)
) as relationship_contract from grouped;
