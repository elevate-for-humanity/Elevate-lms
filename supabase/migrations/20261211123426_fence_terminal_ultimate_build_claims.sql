-- The course can still be published after its old build has been archived.
-- Keep terminal revisions out of both the expired lease sweep and the paid
-- worker claim. A blocked parent can still have a reviewed repair continuation.
-- Patch only the reviewed function while preserving its signature, search path,
-- role checks, owner pause, dependencies, recorded claims and existing grants.
do $migration$
declare
  target regprocedure := 'public.claim_ultimate_course_role_job(text,integer,text)'::regprocedure;
  original_hash constant text := 'cf6df926394718e48e921b80a26765bd1e453af04eff32aa78e3583953698a8f';
  patched_hash constant text := '624a3de607c2e9e60648af71fc07303be859de5d7de5b39372caccd8a302b8de';
  definition text;
  current_hash text;
begin
  select pg_get_functiondef(oid),encode(sha256(convert_to(prosrc,'UTF8')),'hex')
    into definition,current_hash from pg_proc where oid=target;
  if current_hash=patched_hash then return; end if;
  if current_hash is distinct from original_hash then
    raise exception 'ULTIMATE_CLAIM_FUNCTION_CHANGED_REVIEW_REQUIRED';
  end if;
  definition := replace(definition,
    'WHERE external_execution_id IS NULL AND status=''running'' AND lease_expires_at<now()',
    $guard$WHERE external_execution_id IS NULL AND status='running' AND lease_expires_at<now()
    AND EXISTS (SELECT 1 FROM public.ultimate_course_builds parent
      WHERE parent.id=ultimate_build_jobs.build_id
      AND parent.status NOT IN ('archived','published','cancelled','canceled')
      FOR SHARE OF parent SKIP LOCKED)$guard$);
  definition := replace(definition,
    $old$AND b.profile->>'ownerPaused' = 'false'$old$,
    $guard$AND b.profile->>'ownerPaused' = 'false'
  AND b.status NOT IN ('archived','published','cancelled','canceled')$guard$);
  -- Serialize an archive/publish racing the claim without serializing
  -- independent lesson workers for the same active build.
  definition := replace(definition, 'FOR UPDATE OF j SKIP LOCKED LIMIT 1',
    'FOR UPDATE OF j SKIP LOCKED FOR SHARE OF b SKIP LOCKED LIMIT 1');
  execute definition;
  if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid=target)
     is distinct from patched_hash then
    raise exception 'ULTIMATE_CLAIM_TERMINAL_FENCE_NOT_INSTALLED';
  end if;
end $migration$;
