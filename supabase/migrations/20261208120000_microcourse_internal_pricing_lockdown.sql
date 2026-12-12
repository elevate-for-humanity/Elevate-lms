-- Dec 8, 2026: complete the microcourse internal-pricing lockdown begun
-- in the corrected 20261207130000_microcourse_catalog_markup.sql.
--
-- That migration revoked the internal pricing columns
-- (provider_cost_cents, markup_bps) on public.microcourses from the anon
-- role. This companion revokes them from `authenticated` as well, so a
-- signed-in student session cannot read Elevate's provider cost or
-- markup directly from the table either. Students see only the final
-- retail price, through the retail-only public catalog RPC.
--
-- Safety audit behind shipping this now (Dec 8, 2026, line by line):
--   * The checkout route reads course pricing through the admin
--     (service_role) client — requireAdminClient — not the buyer's
--     session, so checkout is unaffected.
--   * lib/billing/fulfillment.ts reads provider_cost_cents from
--     microcourse_order_items (per-order snapshots), a different table.
--   * The remaining provider_cost_cents matches in the codebase belong
--     to the Domainee domain-purchase flow and its own table.
--   * No code path reads microcourses.provider_cost_cents or
--     microcourses.markup_bps under the authenticated role.
-- service_role access is unchanged, and the security-definer catalog
-- functions are unaffected by column grants.
--
-- One transaction: any failure rolls the change back entirely.

begin;

revoke select (provider_cost_cents, markup_bps)
  on table public.microcourses
  from authenticated;

commit;
