-- Refresh scripts/schema-contract/production-schema.json from production.
-- Run against the production project (Supabase dashboard SQL editor or the
-- Management API SQL endpoint). The query returns ONE text value: a JSON
-- object {"tables": { "<table_or_view>": ["<column>", ...], ... }} covering
-- the whole public schema (tables AND views, via information_schema.columns).
-- Save it as production-schema.json, wrapped with:
--   "generated_at": "<ISO timestamp>",
--   "source": "production information_schema (public) via <how you ran it>",
--   "tables": <the object this query returns under "tables">
select json_build_object(
  'tables',
  (select json_object_agg(t.table_name, t.cols)
   from (select table_name,
                json_agg(column_name order by ordinal_position) as cols
         from information_schema.columns
         where table_schema = 'public'
         group by table_name) t)
)::text as snapshot;
