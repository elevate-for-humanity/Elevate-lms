BEGIN;
-- ===========================================================================
-- PART E — Bookkeeping self-check constraint and guard trigger;
--          responses -> sections foreign-key re-assertion
-- ===========================================================================

-- Source M6 (supabase/migrations/20261210040500_allow_bookkeeping_
-- workbook_self_check.sql): the guard function, verbatim apart from
-- CREATE OR REPLACE. It restricts the 'selfCheck' answer key to sections
-- of the Bookkeeping workbook (slug
-- 'intuit-bookkeeping-guided-practice').
CREATE OR REPLACE FUNCTION rpc_private.guard_bookkeeping_workbook_self_check()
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

-- Source M6, constraint swap. The founding table (Part B) carries the
-- pre-self-check answers CHECK under Postgres's automatic name
-- digital_workbook_responses_answers_check — the name M6 drops.
-- [Adaptation: M6 issues one ALTER TABLE with DROP + ADD; it is split
-- here into a DROP CONSTRAINT IF EXISTS and a DO block that adds the
-- replacement only when missing, so the package can be replayed. The
-- replacement CHECK body is verbatim, including NOT VALID: on a fresh QA
-- table there are no rows to validate, and M7's validation runs as the
-- separate post-commit step at the end of this file, exactly as the
-- source orders it.]
ALTER TABLE public.digital_workbook_responses
  DROP CONSTRAINT IF EXISTS digital_workbook_responses_answers_check;
DO $selfcheck$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.digital_workbook_responses'::regclass
      AND conname = 'digital_workbook_responses_answers_check'
  ) THEN
    ALTER TABLE public.digital_workbook_responses
      ADD CONSTRAINT digital_workbook_responses_answers_check CHECK (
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
              + char_length(regexp_replace(answers->>'selfCheck', U&'[^\+\010000-\+\10FFFF]', '', 'g')) <= 1000
          )
        )
      ) NOT VALID;
  END IF;
END; $selfcheck$;

-- Source M6, trigger (verbatim apart from the DROP TRIGGER IF EXISTS
-- adaptation; M6 creates it bare).
DROP TRIGGER IF EXISTS guard_bookkeeping_workbook_self_check ON public.digital_workbook_responses;
CREATE TRIGGER guard_bookkeeping_workbook_self_check
BEFORE INSERT OR UPDATE OF section_id, answers ON public.digital_workbook_responses
FOR EACH ROW WHEN (new.answers ? 'selfCheck')
EXECUTE FUNCTION rpc_private.guard_bookkeeping_workbook_self_check();

-- Source M9 (supabase/migrations/20261220130000_workbook_responses_
-- section_fk.sql), verbatim. On a fresh QA database the founding foreign
-- key from Part B already exists, so this DO block is a no-op; it is kept
-- so the package asserts the same invariant the source asserts, in the
-- same guarded way.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.digital_workbook_responses'::regclass
      AND c.contype = 'f'
      AND a.attname = 'section_id'
      AND c.confrelid = 'public.digital_workbook_sections'::regclass
  ) THEN
    ALTER TABLE public.digital_workbook_responses
      ADD CONSTRAINT digital_workbook_responses_section_id_fk
      FOREIGN KEY (section_id)
      REFERENCES public.digital_workbook_sections(id)
      ON DELETE RESTRICT
      NOT VALID;
  END IF;
END $$;

COMMIT;
COMMIT;
