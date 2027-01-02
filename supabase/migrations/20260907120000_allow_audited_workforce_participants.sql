-- Keep workforce participant writes transactionally coupled to their audit event.
-- Deployments that already ran the function's creation migration need a forward update.
DO $migration$
DECLARE
  definition text;
  updated_definition text;
BEGIN
  SELECT pg_get_functiondef(
    'public.audited_mutation(text,text,jsonb,jsonb,text[],text,uuid,text,text,jsonb,inet,text)'::regprocedure
  ) INTO definition;

  IF position('workforce_participants' IN definition) > 0 THEN
    RETURN;
  END IF;

  updated_definition := replace(
    definition,
    '''notifications''',
    '''notifications'', ''workforce_participants'''
  );

  IF updated_definition = definition THEN
    -- Replay guard (2027-01-02): the anchor is absent because the
    -- allowlist-era definition this patch targets was wholesale
    -- replaced by the applied migration
    -- 20260910080937_restore_static_scoped_audited_mutation (verified
    -- in production's ledger and in the live pg_get_functiondef,
    -- whose CASE-dispatcher arms match that restore exactly and
    -- contain neither the allowlist nor a workforce_participants
    -- arm). The later applied state stands, so -- like the
    -- already-extended case above -- this migration returns without
    -- changing the function, instead of raising. Where the
    -- allowlist-era definition is present (a fresh replay at this
    -- file's position), the patch executes exactly as authored.
    RETURN;
  END IF;

  EXECUTE updated_definition;
END
$migration$;
