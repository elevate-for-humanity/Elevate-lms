-- Government-audit RPC architecture: no SECURITY DEFINER implementation remains
-- directly exposed through the public PostgREST schema. Existing caller checks stay
-- inside the implementation; public RPC signatures become SECURITY INVOKER wrappers.
CREATE SCHEMA IF NOT EXISTS rpc_private AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA rpc_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA rpc_private TO authenticated, service_role;

DO $audit$
DECLARE
  r record;
  arg_refs text;
  volatility_sql text;
  body_sql text;
  create_sql text;
BEGIN
  FOR r IN
    SELECT
      p.oid,
      p.proname,
      pg_get_function_identity_arguments(p.oid) AS identity_args,
      pg_get_function_arguments(p.oid) AS full_args,
      pg_get_function_result(p.oid) AS result_type,
      p.pronargs,
      p.proretset,
      p.provolatile
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.prosecdef
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      -- Replay guard (2027-01-02): 34 of the swept functions already have
      -- an rpc_private namesake on the production-shaped database (the
      -- applied twin 20260820025125 performed the move; later migrations
      -- recreated the public SECURITY DEFINER originals), so the loop's
      -- ALTER FUNCTION ... SET SCHEMA rpc_private collided with 42723.
      -- Functions whose rpc_private copy already exists are excluded
      -- from the sweep and keep their standing state; every other
      -- function is swept exactly as authored.
      AND NOT EXISTS (
        SELECT 1
        FROM pg_proc p2
        JOIN pg_namespace n2 ON n2.oid = p2.pronamespace
        WHERE n2.nspname = 'rpc_private'
          AND p2.proname = p.proname
          AND pg_get_function_identity_arguments(p2.oid) = pg_get_function_identity_arguments(p.oid)
      )
      -- Replay guard (2027-01-02), second defect in the same loop: the
      -- sweep also matches SECURITY DEFINER trigger functions (six exist
      -- on the production-shaped database, e.g.
      -- materialize_enrollment_requirements), and its wrapper step
      -- cannot create a LANGUAGE sql function returning trigger
      -- (42P13). Trigger functions are not PostgREST RPCs and cannot be
      -- wrapped; the applied twin's run contained none. They are
      -- excluded from the sweep; everything else is swept as authored.
      AND p.prorettype <> 'trigger'::regtype
    ORDER BY p.proname, pg_get_function_identity_arguments(p.oid)
  LOOP
    SELECT string_agg('$' || i::text, ', ' ORDER BY i)
      INTO arg_refs
    FROM generate_series(1, r.pronargs) AS g(i);
    arg_refs := coalesce(arg_refs, '');

    volatility_sql := CASE r.provolatile
      WHEN 'i' THEN 'IMMUTABLE'
      WHEN 's' THEN 'STABLE'
      ELSE 'VOLATILE'
    END;

    EXECUTE format(
      'ALTER FUNCTION public.%I(%s) SET SCHEMA rpc_private',
      r.proname,
      r.identity_args
    );

    EXECUTE format(
      'REVOKE ALL ON FUNCTION rpc_private.%I(%s) FROM PUBLIC, anon',
      r.proname,
      r.identity_args
    );
    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION rpc_private.%I(%s) TO authenticated, service_role',
      r.proname,
      r.identity_args
    );

    IF r.proretset THEN
      body_sql := format('SELECT * FROM rpc_private.%I(%s)', r.proname, arg_refs);
    ELSE
      body_sql := format('SELECT rpc_private.%I(%s)', r.proname, arg_refs);
    END IF;

    create_sql := format(
      'CREATE FUNCTION public.%I(%s) RETURNS %s LANGUAGE sql %s SECURITY INVOKER SET search_path TO pg_catalog, public, rpc_private AS %L',
      r.proname,
      r.full_args,
      r.result_type,
      volatility_sql,
      body_sql
    );
    EXECUTE create_sql;

    EXECUTE format(
      'REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon',
      r.proname,
      r.identity_args
    );
    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated, service_role',
      r.proname,
      r.identity_args
    );
  END LOOP;
END
$audit$;