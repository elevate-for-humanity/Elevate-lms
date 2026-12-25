-- Candidate only: owner approval and protected migration rehearsal required.
-- Supabase GoTrue documented NULL -> empty-string recovery for token columns.
-- The exact production readback found two active, email-confirmed learners
-- with the same four NULLs and no token-sent timestamps. No active secret,
-- account identity, confirmation, role, profile or enrollment is changed.
-- A correct environment with no such affected rows is an idempotent no-op.
DO $$
DECLARE
  affected integer;
  eligible integer;
  corrected integer;
  target_ids uuid[];
  scope_fingerprint text;
BEGIN
  SELECT count(*), array_agg(id ORDER BY id), md5(string_agg(id::text,',' ORDER BY id))
    INTO affected,target_ids,scope_fingerprint FROM (
      SELECT u.id FROM auth.users u
      WHERE u.deleted_at IS NULL AND (u.confirmation_token IS NULL
        OR u.recovery_token IS NULL OR u.email_change_token_new IS NULL
        OR u.email_change IS NULL) FOR UPDATE
    ) AS locked_scope;
  SELECT count(*) INTO eligible FROM auth.users u
  WHERE u.id=ANY(target_ids) AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
    AND u.confirmation_token IS NULL AND u.recovery_token IS NULL
    AND u.email_change_token_new IS NULL AND u.email_change IS NULL
    AND u.confirmation_sent_at IS NULL AND u.recovery_sent_at IS NULL
    AND u.email_change_sent_at IS NULL
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=u.id
      AND p.role IN ('student','learner','apprentice'));
  IF affected NOT IN (0,2) OR eligible <> affected
     OR (affected=2 AND scope_fingerprint IS DISTINCT FROM '0f24022dd640c32c3b7bfcef3b132107') THEN
    RAISE EXCEPTION 'AUTH_NULL_TOKEN_REPAIR_SCOPE_CHANGED';
  END IF;
  IF affected = 0 THEN RETURN; END IF;
  UPDATE auth.users u
  SET confirmation_token='', recovery_token='', email_change_token_new='', email_change=''
  WHERE u.id=ANY(target_ids) AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
    AND u.confirmation_token IS NULL AND u.recovery_token IS NULL
    AND u.email_change_token_new IS NULL AND u.email_change IS NULL
    AND u.confirmation_sent_at IS NULL AND u.recovery_sent_at IS NULL
    AND u.email_change_sent_at IS NULL
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=u.id
      AND p.role IN ('student','learner','apprentice'));
  GET DIAGNOSTICS corrected = ROW_COUNT;
  IF corrected <> affected OR EXISTS (SELECT 1 FROM auth.users u
    WHERE u.deleted_at IS NULL AND (u.confirmation_token IS NULL
      OR u.recovery_token IS NULL OR u.email_change_token_new IS NULL
      OR u.email_change IS NULL)) THEN
    RAISE EXCEPTION 'AUTH_NULL_TOKEN_REPAIR_READBACK_FAILED';
  END IF;
END $$;
