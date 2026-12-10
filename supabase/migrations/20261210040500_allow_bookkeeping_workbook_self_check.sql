-- Keep the exclusive lock limited to the constraint swap and trigger install.
set local lock_timeout = '5s';

create function rpc_private.guard_bookkeeping_workbook_self_check()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.digital_workbook_sections section
    join public.digital_workbooks workbook on workbook.id = section.workbook_id
    where section.id = new.section_id and workbook.slug = 'intuit-bookkeeping-guided-practice'
  ) then
    raise exception 'WORKBOOK_SELF_CHECK_SECTION_REQUIRED' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function rpc_private.guard_bookkeeping_workbook_self_check() from public;

alter table public.digital_workbook_responses
  drop constraint digital_workbook_responses_answers_check,
  add constraint digital_workbook_responses_answers_check check (
    jsonb_typeof(answers) = 'object'
    and octet_length(answers::text) <= 60000
    and (answers - array['notes', 'practice1', 'practice2', 'practice3', 'nextGoal', 'selfCheck']) = '{}'::jsonb
    and jsonb_path_query_array(answers, '$.*?(@.type() != "string")') = '[]'::jsonb
    and (
      not (answers ? 'selfCheck')
      or (
        -- Match JavaScript trim and count UTF-16 units, including surrogate pairs.
        btrim(answers->>'selfCheck', U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''
        and char_length(answers->>'selfCheck')
          + char_length(regexp_replace(answers->>'selfCheck', U&'[^\+010000-\+10FFFF]', '', 'g')) <= 1000
      )
    )
  ) not valid;

create trigger guard_bookkeeping_workbook_self_check
before insert or update of section_id, answers on public.digital_workbook_responses
for each row when (new.answers ? 'selfCheck')
execute function rpc_private.guard_bookkeeping_workbook_self_check();
