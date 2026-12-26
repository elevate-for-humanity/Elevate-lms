-- Owner-approved format-only Auth compatibility repair for two archived,
-- inactive, suspended students. Preserve the suspension and all other data.
-- This finite date is the approved 100-year horizon, not an unban.
-- The exact source and fictional-identity atomic rehearsal are release gated.
DO $$
DECLARE
  pinned_id_digests constant text[] := ARRAY[
    '0253682223edb29cd045a4e6385823136b361f87c00658ee42f3af3fa74a18ca',
    '277505ada8c441be8bc54f9159a1c02d2bbffbb3955627565fa4dfa1e09069d7'
  ];
  finite_ban constant timestamptz := '2126-12-26 00:00:00+00'::timestamptz;
  target_count integer;
  affected integer;
  eligible integer;
  corrected integer;
  target_ids uuid[];
  scope_fingerprint text;
  auth_before text;
  profiles_before text;
BEGIN
  SELECT count(*), array_agg(id ORDER BY id), md5(string_agg(id::text,',' ORDER BY id))
    INTO target_count,target_ids,scope_fingerprint FROM (
      SELECT u.id FROM auth.users u
      WHERE encode(sha256(convert_to(u.id::text,'UTF8')),'hex')=ANY(pinned_id_digests)
      FOR UPDATE
    ) AS locked_scope;
  SELECT count(*) INTO affected FROM auth.users u
    WHERE u.deleted_at IS NULL AND u.banned_until='infinity'::timestamptz;
  -- A clean nonproduction environment with none of the approved identities
  -- is a no-op, but must not contain any unapproved infinite live ban.
  IF target_count=0 AND affected=0 THEN RETURN; END IF;
  IF target_count<>2 OR scope_fingerprint IS DISTINCT FROM '60923ea67bf8dfef00d82d4f6497619e'
      OR affected NOT IN (0,2) THEN
    RAISE EXCEPTION 'AUTH_FINITE_BAN_REPAIR_SCOPE_CHANGED';
  END IF;
  PERFORM p.id FROM public.profiles p WHERE p.id=ANY(target_ids) FOR UPDATE;
  SELECT count(*) INTO eligible FROM auth.users u
  WHERE u.id=ANY(target_ids) AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
    AND u.banned_until=(CASE WHEN affected=2 THEN 'infinity'::timestamptz ELSE finite_ban END)
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=u.id
      AND p.role::text='student' AND p.status='archived' AND p.suspended IS TRUE
      AND p.is_active IS FALSE AND p.enrollment_status='suspended');
  IF eligible<>2 OR finite_ban<=current_timestamp THEN
    RAISE EXCEPTION 'AUTH_FINITE_BAN_REPAIR_SCOPE_CHANGED';
  END IF;
  -- Replay succeeds only with the exact already-converted date and the same
  -- suspended archived scope; a premature unban or mixed state is rejected.
  IF affected=0 THEN RETURN; END IF;
  SELECT md5(string_agg((to_jsonb(u)-'banned_until')::text,E'\n' ORDER BY u.id))
    INTO auth_before FROM auth.users u WHERE u.id=ANY(target_ids);
  SELECT md5(string_agg(to_jsonb(p)::text,E'\n' ORDER BY p.id))
    INTO profiles_before FROM public.profiles p WHERE p.id=ANY(target_ids);
  UPDATE auth.users u SET banned_until=finite_ban
  WHERE u.id=ANY(target_ids) AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
    AND u.banned_until='infinity'::timestamptz
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=u.id
      AND p.role::text='student' AND p.status='archived' AND p.suspended IS TRUE
      AND p.is_active IS FALSE AND p.enrollment_status='suspended');
  GET DIAGNOSTICS corrected = ROW_COUNT;
  IF corrected<>2 OR EXISTS (SELECT 1 FROM auth.users u WHERE u.deleted_at IS NULL
    AND u.banned_until='infinity'::timestamptz)
    OR (SELECT count(*) FROM auth.users u WHERE u.id=ANY(target_ids)
      AND u.deleted_at IS NULL AND u.banned_until=finite_ban AND isfinite(u.banned_until))<>2
    OR auth_before IS DISTINCT FROM (SELECT md5(string_agg((to_jsonb(u)-'banned_until')::text,E'\n'
      ORDER BY u.id)) FROM auth.users u WHERE u.id=ANY(target_ids))
    OR profiles_before IS DISTINCT FROM (SELECT md5(string_agg(to_jsonb(p)::text,E'\n'
      ORDER BY p.id)) FROM public.profiles p WHERE p.id=ANY(target_ids)) THEN
    RAISE EXCEPTION 'AUTH_FINITE_BAN_REPAIR_READBACK_FAILED';
  END IF;
END $$;
