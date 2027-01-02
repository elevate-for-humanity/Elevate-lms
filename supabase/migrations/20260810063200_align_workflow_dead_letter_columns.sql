-- Replay guard (2027-01-02): this file re-states the two column renames
-- already performed by its earlier twin
-- 20260810054845_align_workflow_dead_letter_columns.sql (the version
-- production actually applied). On a fresh preview replay the twin runs
-- first, so the unguarded RENAME COLUMN statements failed with 42703
-- (source column no longer exists). Each rename now runs only when its
-- source column is still present; where it is, the original statement
-- executes unchanged, so the end state is identical.

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'workflow_dead_letters'
      and column_name = 'last_error'
  ) then
    alter table public.workflow_dead_letters rename column last_error to error;
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'workflow_dead_letters'
      and column_name = 'payload'
  ) then
    alter table public.workflow_dead_letters rename column payload to trigger_payload;
  end if;
end $$;
