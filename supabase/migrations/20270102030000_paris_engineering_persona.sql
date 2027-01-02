-- PARIS persona split — code-level completion (owner-adopted unified
-- engineering team spec, Jan 1, 2027; unified-team corrective audit
-- §5.2 item 5: "Separate PARIS public-facing guidance from privileged
-- engineering orchestration — FIXED at the registry level; STILL OPEN
-- at the code level").
--
-- What the registry held before this migration (production read,
-- Jan 2, 2027): ONE ai_agents row for PARIS — slug 'paris', role
-- 'public_guide' — with metadata.spec_surfaces recording BOTH surfaces
-- (["public_guide","engineering_orchestration"], migration
-- 20270101150000). Every surface resolved that same row: the public
-- guide AND the privileged Dev Studio / repair task system
-- (lib/devstudio/os/task-runner.ts loads the agent row by slug at
-- task creation and stamps its id on the task). PARIS the engineering
-- orchestrator had no identity of his own in the record.
--
-- This migration creates the second identity:
--   * 'paris' keeps the public_guide surface (public guide, business
--     interviewer, learner coach) — unchanged.
--   * 'paris-engineering' is the engineering_orchestration surface:
--     repair orchestration, root-cause analysis, agent coordination,
--     release coordination, production verification.
-- The code half (task-runner resolving the engineering surface to
-- this row, with fallback to 'paris' while this migration is still
-- in flight) lands in the same change. Role key is the spec surface
-- name itself; lib/ai/paris-identity.ts maps the slug to the PARIS
-- capability so the combined runtime dispatches exactly as before —
-- what changes is the accountable identity on the work, not the
-- capability set.
--
-- Idempotent: safe to replay (on conflict (slug) do update), the
-- same shape migration 20270101150000 used for ELLIS.

insert into public.ai_agents (
  name, slug, role, status, description, capabilities, permissions,
  model_hint, voice_enabled, voice_type, tools, metrics, metadata
) values (
  'PARIS — Engineering',
  'paris-engineering',
  'engineering_orchestration',
  'idle',
  'PARIS engineering orchestration surface: chief AI systems architect for the unified engineering team — autonomous repair orchestration, root-cause analysis, task decomposition, agent coordination, dependency reconciliation, release coordination, and production verification. The privileged engineering identity, separate from the public guide surface (slug ''paris'', role ''public_guide'').',
  '["repair_orchestration","root_cause_analysis","task_decomposition","agent_coordination","dependency_reconciliation","release_coordination","repair_ledger","production_verification"]'::jsonb,
  '{}'::jsonb,
  'openai:gpt-4.1-mini',
  false,
  'professional',
  '{}'::text[],
  '{}'::jsonb,
  '{"agent_id":"PARIS","canonical":true,"persona_of":"paris","spec_role":"chief_orchestrator","spec_surface":"engineering_orchestration","spec_adopted":"2027-01-01","persona_split":"2027-01-02"}'::jsonb
)
on conflict (slug) do update set
  role = excluded.role,
  description = excluded.description,
  capabilities = excluded.capabilities,
  metadata = public.ai_agents.metadata || excluded.metadata,
  updated_at = now();

-- Record the split on the public-guide row as well, so either row
-- tells the whole story: the surfaces now resolve to distinct rows.
update public.ai_agents set
  metadata = metadata || '{"persona_split":"2027-01-02","engineering_persona_slug":"paris-engineering"}'::jsonb,
  updated_at = now()
where slug = 'paris';
