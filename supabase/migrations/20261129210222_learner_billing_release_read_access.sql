-- Restore table read access; the existing owner-only SELECT policy remains enforced.
GRANT SELECT ON public.billing_migration_authorizations TO authenticated;
