-- Isolated QA only. Function parity repair for project isdgjcdabhxxozarmxta.
-- Restores production's current definitions (captured verbatim from
-- pg_get_functiondef on cuxzzpsyufcewtmicszk, 2026-12-29) for the four
-- functions QA had drifted behind on:
--   public.can_edit_digital_workbook        md5(prosrc) 189d44282ae0ffdbf5976a4ce0bc090c
--     (QA held the retired payment-gated body, 24fa7ad385d1ea17fb6a5d1d5ba6;
--      production's enrollment-status body is reviewed migration 20261228143500)
--   rpc_private.workbook_program_access     md5(prosrc) 8714cf45dbc12d19e0ffac8ce8719209
--     (QA lacked the instructor-assignment and holder-program paths)
--   rpc_private.ensure_app_trial_wallet     md5(prosrc) c5a318bd58d891f036f11c4c668d381b
--   public.ensure_app_trial_wallet          md5(prosrc) b0f23b0b34fbc098748f68efa063d166
--     (QA held a delegating wrapper over a trial-gated rpc_private body;
--      production's public body is the implementation and writes the
--      'trial_grant' ledger row)
-- Dependencies (rpc_private.workbook_purchase_access,
-- rpc_private.assigned_educator_course_read,
-- rpc_private.holder_program_workbook_read) already match production.
-- Do not replay into production; production already holds these bodies.
-- Apply after 20261228193218 (qa_hvac_workbook_course_version_continuity).
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM private.qa_environment_identity WHERE project_ref='isdgjcdabhxxozarmxta') THEN RAISE EXCEPTION 'QA identity mismatch'; END IF; END $$;

CREATE OR REPLACE FUNCTION rpc_private.ensure_app_trial_wallet(p_user_id uuid, p_app_slug text, p_trial_credits integer DEFAULT 500)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ declare v_balance integer; v_role text := auth.role(); begin if v_role is distinct from 'service_role' then if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'not authorized'; end if; end if; insert into public.user_app_credit_wallets(user_id,app_slug,balance,lifetime_granted,lifetime_used) values(p_user_id,p_app_slug,greatest(p_trial_credits,0),greatest(p_trial_credits,0),0) on conflict(user_id,app_slug) do nothing; select balance into v_balance from public.user_app_credit_wallets where user_id=p_user_id and app_slug=p_app_slug; return coalesce(v_balance,0); end; $function$;

CREATE OR REPLACE FUNCTION public.ensure_app_trial_wallet(p_user_id uuid, p_app_slug text, p_trial_credits integer DEFAULT 500)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_balance integer;
  v_role text := auth.role();
  v_granted integer := greatest(p_trial_credits, 0);
  v_inserted boolean := false;
begin
  if v_role is distinct from 'service_role' then
    if auth.uid() is null or auth.uid() <> p_user_id then
      raise exception 'not authorized';
    end if;
  end if;

  insert into public.user_app_credit_wallets (
    user_id, app_slug, balance, lifetime_granted, lifetime_used
  ) values (
    p_user_id, p_app_slug, v_granted, v_granted, 0
  )
  on conflict (user_id, app_slug) do nothing;

  v_inserted := found;

  select balance into v_balance
  from public.user_app_credit_wallets
  where user_id = p_user_id and app_slug = p_app_slug;

  if v_inserted and v_granted > 0 then
    insert into public.user_app_credit_ledger (
      user_id, app_slug, operation, credits_delta, balance_after, source, metadata
    ) values (
      p_user_id, p_app_slug, 'trial_grant', v_granted, coalesce(v_balance, v_granted),
      'trial', '{"grant": "trial"}'::jsonb
    );
  end if;

  return coalesce(v_balance, 0);
end;
$function$;

CREATE OR REPLACE FUNCTION rpc_private.workbook_program_access(p_program uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.program_enrollments e
 WHERE coalesce(e.user_id,e.student_id)=(SELECT auth.uid()) AND e.program_id=p_program
 AND e.revoked_at IS NULL AND e.status IN ('active','enrolled','in_progress','confirmed','completed'))
 OR EXISTS(SELECT 1 FROM public.instructor_assignments a JOIN public.courses c ON c.id=a.course_id
 WHERE a.instructor_id=(SELECT auth.uid()) AND a.active AND c.program_id=p_program
 AND c.is_active AND c.status='published' AND rpc_private.assigned_educator_course_read(c.id))
 OR rpc_private.holder_program_workbook_read(p_program)
$function$;

CREATE OR REPLACE FUNCTION public.can_edit_digital_workbook(p_workbook_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select auth.uid() is not null and exists (
    select 1 from public.digital_workbooks w
    where w.id=p_workbook_id and w.is_active and (
      (
        exists (
          select 1 from public.program_enrollments e
          where coalesce(e.user_id,e.student_id)=(select auth.uid())
            and e.program_id=w.program_id and e.revoked_at is null
            and e.status in ('active','enrolled','in_progress','confirmed','completed')
        )
        and (
          w.slug not in ('hvac-epa608-guided-practice','hvac-technician-workbook-v2')
          or exists (
            select 1 from public.course_enrollments ce
            join public.courses c on c.id=ce.course_id
            where ce.student_id=(select auth.uid()) and ce.revoked_at is null
              and ce.status in ('active','completed')
              and c.program_id=w.program_id and c.is_active and c.status='published'
              and c.slug=case w.slug
                when 'hvac-epa608-guided-practice' then 'epa608-replacement-20261019'
                when 'hvac-technician-workbook-v2' then 'hvac-v2-20261224' end
          )
        )
      ) or rpc_private.workbook_purchase_access(w.id)
    )
  )
$function$;

DO $verify$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'can_edit_digital_workbook')
       IS DISTINCT FROM '189d44282ae0ffdbf5976a4ce0bc090c'
     OR (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'rpc_private' AND p.proname = 'workbook_program_access')
       IS DISTINCT FROM '8714cf45dbc12d19e0ffac8ce8719209'
     OR (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'rpc_private' AND p.proname = 'ensure_app_trial_wallet')
       IS DISTINCT FROM 'c5a318bd58d891f036f11c4c668d381b'
     OR (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'ensure_app_trial_wallet')
       IS DISTINCT FROM 'b0f23b0b34fbc098748f68efa063d166' THEN
    RAISE EXCEPTION 'QA workbook/trial-wallet function parity: md5 verification failed';
  END IF;
END
$verify$;
NOTIFY pgrst, 'reload schema';
