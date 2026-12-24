-- 20261224190000_partner_users_policy_recursion_cure.sql
-- Corrective migration (gate train, 2026-12-24). The policy applied by
-- 20260124000002_partner_shop_system.sql ("Partner admins can manage partner
-- users") selected from partner_users inside its own policy expression, so
-- every authenticated read of partner_users failed with Postgres 42P17
-- (infinite recursion detected in policy), which surfaced in Admin as
-- ROLE_LOOKUP_UNAVAILABLE / "Dashboard records could not load" on every
-- records page. This replaces the self-referencing policy with the platform's
-- established pattern: a SECURITY DEFINER helper in security_private whose
-- inner lookup runs outside RLS and cannot recurse.
-- Evidence + diagnosis: gate-train/admin-records-fault-20261224.md
-- Applied to production 2026-12-24 ahead of this file (live-outage cure);
-- the statements are idempotent so the reviewed runner can register safely.

create or replace function security_private.partner_admin_partner_ids()
returns setof uuid
language sql
security definer
set search_path = ''
stable
as $$
  select partner_id from public.partner_users
  where user_id = (select auth.uid()) and role = 'partner_admin'
$$;
revoke all on function security_private.partner_admin_partner_ids() from public;
grant execute on function security_private.partner_admin_partner_ids() to authenticated, service_role;

drop policy if exists "Partner admins can manage partner users" on public.partner_users;
create policy "Partner admins can manage partner users"
  on public.partner_users for all
  using (partner_id in (select security_private.partner_admin_partner_ids()))
  with check (partner_id in (select security_private.partner_admin_partner_ids()));

-- Sibling gap from the same source file: partner_program_access carries RLS
-- policies for authenticated/public but never received table grants, so
-- session reads failed 42501 before RLS. Grant the privileges its policies
-- govern; RLS still controls row visibility.
grant select, insert, update, delete on public.partner_program_access to authenticated;
