-- The release verification reads the restricted-source predicate through
-- the Supabase Management API with read_only queries, which execute as
-- supabase_read_only_user. That role was not in the grant list of
-- 20261213115438_restrict_external_training, so every release
-- verification since that migration has failed with "permission denied
-- for function restricted_training_source". Grant the read-only API
-- role execute on the predicate. anon and public stay revoked;
-- authenticated and service_role keep their existing grants.
grant execute on function public.restricted_training_source(jsonb) to supabase_read_only_user;
