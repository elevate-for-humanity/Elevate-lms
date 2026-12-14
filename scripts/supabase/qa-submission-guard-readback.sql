select exists (
  select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
  where t.tgrelid = to_regclass('public.job_queue')
    and t.tgname = 'skip_qa_application_submission'
    and not t.tgisinternal and t.tgenabled in ('O','A')
    and t.tgtype = 7 -- BEFORE INSERT FOR EACH ROW
    and t.tgqual is null and t.tgnargs = 0
    and p.oid = to_regprocedure('public.skip_qa_application_submission()')
    and not p.prosecdef and p.proconfig = array['search_path=pg_catalog']
    and md5(p.prosrc) = 'd81ac09934f238ac1d2a83fa4d7b5257'
) as qa_submission_guard_ready
