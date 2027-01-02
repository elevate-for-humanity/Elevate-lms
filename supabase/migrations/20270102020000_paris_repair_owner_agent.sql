-- PARIS repair ownership (owner order, Jan 1, 2027): "Why is my name
-- stamped... there needs to be a column with the agents on jobs."
--
-- Every repair is owned by the agent doing the work. actor_id remains
-- the authorizing admin identity the claim path requires (the
-- execution guard treats it as immutable and the claim RPC binds to
-- it); owner_agent is the accountable agent, folded onto the row by
-- the monitor tick from the repair's own claim event in
-- paris_repair_events (whose payload names the coordinator that took
-- the job). Ownership displayed or recorded for a repair is always
-- the agent, never the owner.
--
-- Applied live to production on 2027-01-02 ahead of this file landing
-- (the engine's fold writer ships in the same change); the statement
-- is idempotent so the migration ledger and the repo record agree.
alter table public.paris_code_repairs
  add column if not exists owner_agent text;

comment on column public.paris_code_repairs.owner_agent is
  'Accountable agent for this repair (e.g. PARIS), folded from paris_repair_events by the monitor tick. actor_id remains the authorizing identity; ownership displayed/recorded for a repair is always the agent.';
