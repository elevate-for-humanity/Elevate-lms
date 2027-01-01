-- Partner directory empty-state fix: /partner-directory rendered
-- "Partner listings are being updated" for every visitor because the
-- anonymous (anon) read of public.partners failed with
-- 42501 "permission denied for table profiles".
--
-- Root cause: four RLS policies on public.partners are declared
-- TO public (which includes the anon role) but their USING clauses
-- subquery tables the anon role holds no privilege on:
--   "Admins can manage partners"        -> EXISTS (SELECT FROM profiles ...)
--   "partners_admin"                    -> EXISTS (SELECT FROM profiles ...)
--   "partners_admin_select"             -> EXISTS (SELECT FROM profiles ...)
--   "Partner users can view own partner" -> partner_id IN (SELECT FROM partner_users ...)
-- Postgres evaluates every permissive policy whose roles overlap the
-- caller's roles, so EVERY anon SELECT on partners had to evaluate those
-- subqueries and died on the missing table privilege — even though the
-- public-read policies themselves (is_active = true) are satisfied by
-- 65 active partner rows and anon holds SELECT on partners itself.
-- lib/marketing/public-content.ts getPartnerListings() catches the error
-- and returns [], which PartnerDirectory.tsx renders as the empty state.
--
-- Why these policies can move to `authenticated` without changing any
-- legitimate behavior: each one's USING clause can only ever be true for
-- a signed-in user — auth.uid() is NULL for anon, so the profiles EXISTS
-- can never match, and the partner_users match can never match. Admins,
-- staff, and partner users are always authenticated when they act, and
-- the authenticated role holds the SELECT grants on profiles and
-- partner_users that the subqueries need. Nothing is granted to anon;
-- the public-read policies (is_active = true) are untouched.
--
-- The tempting alternative — GRANT SELECT ON profiles TO anon (the
-- PostgREST hint) — is rejected: it would expose the profiles table to
-- anonymous table-level access to satisfy a policy subquery.

ALTER POLICY "Admins can manage partners" ON public.partners TO authenticated;
ALTER POLICY "partners_admin" ON public.partners TO authenticated;
ALTER POLICY "partners_admin_select" ON public.partners TO authenticated;
ALTER POLICY "Partner users can view own partner" ON public.partners TO authenticated;
