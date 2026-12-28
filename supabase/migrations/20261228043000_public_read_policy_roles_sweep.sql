-- Sweep of the partners 42501 defect class fixed for the partner directory in
-- 20261228040000_partners_public_read_policy_roles: RLS policies declared
-- TO public (a pseudo-role that includes anon) whose clauses subquery tables
-- the anonymous role holds no privilege on (profiles / partner_users). Every
-- anonymously readable table carrying that shape gets the same root fix:
-- scope the offending policy to authenticated.
--
-- Behavior-preserving for everyone legitimate: each clause below can only
-- ever be true for a signed-in user (auth.uid() is NULL for anon, so the
-- profiles EXISTS / admin match could never pass anonymously anyway), and
-- authenticated holds the profiles grants the subqueries need. Nothing is
-- granted to anon; the public-read policies are untouched.
--
-- Live 42501 failures under the anon key before this migration:
--   certification_bodies, program_certification_pathways
-- Same shape, latent (reads currently succeed, class closed regardless):
--   discussion_posts, discussion_threads, events, volunteer_opportunities
-- Same shape on the write path only (anon holds no UPDATE grant):
--   training_lessons.training_lessons_admin_write

ALTER POLICY "cb_admin_all" ON public.certification_bodies TO authenticated;
ALTER POLICY "pcp_admin_all" ON public.program_certification_pathways TO authenticated;
ALTER POLICY "admin_all" ON public.discussion_posts TO authenticated;
ALTER POLICY "admin_all" ON public.discussion_threads TO authenticated;
ALTER POLICY "admin_all" ON public.events TO authenticated;
ALTER POLICY "admin_all" ON public.volunteer_opportunities TO authenticated;
ALTER POLICY "training_lessons_admin_write" ON public.training_lessons TO authenticated;
