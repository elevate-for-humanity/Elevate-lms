-- Unified AI Engineering Team — permission maps + dead-table rewire
-- (owner orders, Jan 1, 2027: permission maps the runtime actually
-- reads; ELLIS's lane; agent_task_assignments / agent_activities /
-- ai_agent_status REWIRED with real writers, not retired).
--
-- What production actually held before this migration (production
-- read, Jan 1, 2027, ~23:15Z):
--   * ai_agents: 15 rows (incl. slug 'ellis', role
--     infrastructure_engineering, created by 20270101150000), and
--     permissions = '{}' on EVERY row. Nothing in lib/ai read the
--     column — it was decorative. This migration populates a
--     least-privilege, lane-scoped map per agent, and the code half
--     (lib/ai/agent-permissions.ts, wired into the lane engine's
--     claim/execution path) reads it on every drain.
--   * agent_task_assignments.agent_id carried a foreign key to
--     public.workforce_agents(id) — a table with 0 rows — so no
--     writer could ever have recorded an assignment for a real
--     ai_agents identity. The FK is repointed to ai_agents(id),
--     the identity the repair journey records as owner_agent (the
--     agent slug's registry row).
--   * ai_agent_status CHECK constraints made the table unwritable
--     for the real team: agent_type allowed only
--     ('PARS','ELLIE','LIZZY','ZORA','ROUTER') — 'PARS' is a typo
--     for PARIS and ELLIS is absent — and status allowed only
--     ('active','busy','offline'), while the feed-health watchdogs
--     derive 'error' / 'active' / 'idle'. Both checks are widened
--     to the real vocabulary (existing values kept).
--
-- Permission-map shape (read by lib/ai/agent-permissions.ts):
--   { version, lane, tools[], capabilities[], surfaces[],
--     self_grant: { mode: 'in_map_only',
--                   outside_scope: 'named_setup_item_never_runtime_stall' },
--     denied[] }
-- The self-grant regime (owner, Dec 24, 2026): a component may
-- self-grant INSIDE its map's scope; anything outside the map is a
-- named setup item, never a runtime stall and never a blanket
-- grant. Tool lists mirror the AI tool registry's own per-agent
-- grants (lib/ai/tools/registry.ts) plus the lane-internal tools
-- the lane engine dispatches (paris.crew.review for the crew lanes,
-- ellis.database.census for ELLIS). migrations.* stay denied for
-- every agent in the background-drain layer: the registry grants
-- database_administration to no agent (super_admin + explicit
-- human confirmation only), and owner payment / credential /
-- deletion surfaces stay human-only for every lane.
--
-- Every statement is idempotent: the permission writes are pure
-- SETs keyed by slug, and the constraint repairs check the current
-- catalog state before acting, so this file is safe to re-run.

-- ----------------------------------------------------------------
-- 1. Named-lane permission maps
-- ----------------------------------------------------------------

update public.ai_agents set permissions = '{
  "version": 1,
  "lane": "PARIS",
  "tools": ["analytics.read","applications.approve","applications.search","browser.execute","browser.launch","communications.bulkEmail","communications.remind","courses.generate","courses.health","courses.status","deployments.autopilot","devstudio.health","enrollments.create","enrollments.search","organization.directory","paris.supervision","programs.list","reports.run","studio.engineering.execute","studio.repository.status","studio.runtime.exec","studio.runtime.files","system.health","wioa.followups","wioa.list","wioa.performance","workflows.inspect","workflows.runTests"],
  "capabilities": ["business_interview","website_builder","learner_coaching","navigation","career_guidance","repair_orchestration","root_cause_analysis","task_decomposition","agent_coordination","dependency_reconciliation","release_coordination","repair_ledger","production_verification"],
  "surfaces": ["paris_code_repairs","/api/paris/execute","ai_tasks:PARIS"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'paris';

update public.ai_agents set permissions = '{
  "version": 1,
  "lane": "ELLIE",
  "tools": ["paris.crew.review","communications.remind","courses.edit","courses.generate","courses.health","courses.publish","courses.status","enrollments.create","enrollments.search","organization.directory","paris.supervision","programs.list","risk.assignCounselor","students.search","workflows.inspect"],
  "capabilities": ["course_generation","curriculum_design","adaptive_learning","assessment_design","remediation","course_builder","simulations","workbooks","student_dashboards","enrollment_workflows","video_learning","certifications","accessibility","learning_analytics"],
  "surfaces": ["ai_tasks:ELLIE","lms","course_builder"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback","studio.engineering.execute","deployments.autopilot"]
}'::jsonb, updated_at = now() where slug = 'ellie';

update public.ai_agents set permissions = '{
  "version": 1,
  "lane": "ELLIS",
  "tools": ["ellis.database.census","system.health","devstudio.health","workflows.inspect","studio.repository.status"],
  "capabilities": ["supabase","postgresql","schema_validation","google_cloud","cloud_run","authentication","api_reliability","integrations","row_level_security","tenant_isolation","ai_infrastructure","reliability","cost_control","deployment_support"],
  "surfaces": ["ai_tasks:ELLIS","supabase:read","platform_health:read"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback","studio.engineering.execute","deployments.autopilot","studio.runtime.exec"]
}'::jsonb, updated_at = now() where slug = 'ellis';

update public.ai_agents set permissions = '{
  "version": 1,
  "lane": "LIZZY",
  "tools": ["paris.crew.review","analytics.read","applications.search","browser.execute","browser.launch","certificates.issue","cohorts.list","communications.remind","courses.generate","courses.health","courses.status","devstudio.gitPush","devstudio.health","documents.sendForSignature","email.sendTest","enrollments.search","exports.run","organization.directory","paris.supervision","payouts.list","payouts.markPaid","programs.list","quickbooks.authorization","quickbooks.status","quickbooks.syncExpenses","quickbooks.syncPayroll","reports.run","students.search","studio.engineering.execute","studio.repository.status","studio.runtime.exec","studio.runtime.files","system.health","trials.manage","video.generate","wioa.followups","wioa.list","wioa.performance","workflows.inspect","workflows.runTests"],
  "capabilities": ["administration","workflow_execution","deployment_diagnostics","reporting","lifecycle_operations","website_creation","web_design","responsive_design","media_production","commercial_production","interactive_content","marketing_pages","seo","media_repair"],
  "surfaces": ["ai_tasks:LIZZY","devstudio","media"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'lizzy';

update public.ai_agents set permissions = '{
  "version": 1,
  "lane": "ZORA",
  "tools": ["paris.crew.review","analytics.read","applications.search","certificates.issue","cohorts.list","compliance.findings.create","compliance.items.correct","compliance.release-hold.create","compliance.remediation.create","courses.health","courses.status","devstudio.health","enrollments.search","organization.directory","paris.supervision","programs.list","quickbooks.status","reports.run","risk.assignCounselor","risk.flagLearner","students.search","studio.repository.status","studio.runtime.files","system.health","wioa.followups","wioa.list","wioa.performance","workflows.inspect"],
  "capabilities": ["compliance","evidence_review","policy_analysis","claim_verification","audit_preparation","unit_testing","integration_testing","regression_testing","end_to_end_testing","browser_testing","device_testing","security_testing","privacy_testing","payment_testing","accessibility_testing","production_verification","release_certification","continuous_monitoring"],
  "surfaces": ["ai_tasks:ZORA","compliance_events"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback","studio.engineering.execute","studio.runtime.exec","deployments.autopilot"]
}'::jsonb, updated_at = now() where slug = 'zora';

-- ----------------------------------------------------------------
-- 2. Builder-persona permission maps (Dev Studio surfaces only)
-- ----------------------------------------------------------------

update public.ai_agents set permissions = '{
  "version": 1, "lane": "BUILDER:architect",
  "tools": [],
  "capabilities": ["system_design","schema_planning","api_design"],
  "surfaces": ["devstudio:chat","devstudio:system_design"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'ai-architect';

update public.ai_agents set permissions = '{
  "version": 1, "lane": "BUILDER:developer",
  "tools": [],
  "capabilities": ["code_generation","refactoring","debugging"],
  "surfaces": ["devstudio:chat","devstudio:code"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'ai-developer';

update public.ai_agents set permissions = '{
  "version": 1, "lane": "BUILDER:debugger",
  "tools": [],
  "capabilities": ["error_analysis","stack_trace","fix_suggestion"],
  "surfaces": ["devstudio:chat","devstudio:debug"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'ai-debugger';

update public.ai_agents set permissions = '{
  "version": 1, "lane": "BUILDER:devops",
  "tools": [],
  "capabilities": ["deployment","monitoring","infrastructure"],
  "surfaces": ["devstudio:chat","devstudio:operations"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'ai-devops-engineer';

update public.ai_agents set permissions = '{
  "version": 1, "lane": "BUILDER:qa_tester",
  "tools": [],
  "capabilities": ["test_generation","regression_testing","smoke_testing"],
  "surfaces": ["devstudio:chat","devstudio:testing"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'ai-qa-tester';

update public.ai_agents set permissions = '{
  "version": 1, "lane": "BUILDER:website_manager",
  "tools": [],
  "capabilities": ["seo","content_updates","performance_optimization"],
  "surfaces": ["devstudio:chat","devstudio:websites"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'ai-website-manager';

update public.ai_agents set permissions = '{
  "version": 1, "lane": "BUILDER:lms_builder",
  "tools": [],
  "capabilities": ["course_generation","curriculum_design","content_creation"],
  "surfaces": ["devstudio:chat","devstudio:lms"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'ai-lms-builder';

update public.ai_agents set permissions = '{
  "version": 1, "lane": "BUILDER:workflow_builder",
  "tools": [],
  "capabilities": ["automation","cron_jobs","event_triggers"],
  "surfaces": ["devstudio:chat","devstudio:workflows"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'ai-workflow-builder';

update public.ai_agents set permissions = '{
  "version": 1, "lane": "BUILDER:compliance",
  "tools": [],
  "capabilities": ["wioa_reporting","audit_preparation","policy_enforcement"],
  "surfaces": ["devstudio:chat","devstudio:compliance"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'ai-compliance-assistant';

update public.ai_agents set permissions = '{
  "version": 1, "lane": "BUILDER:business_ops",
  "tools": [],
  "capabilities": ["analytics","reporting","process_optimization"],
  "surfaces": ["devstudio:chat","devstudio:operations"],
  "self_grant": {"mode": "in_map_only", "outside_scope": "named_setup_item_never_runtime_stall"},
  "denied": ["payment_changes","credential_awards","record_deletion","migrations.run","migrations.applyAll","migrations.rollback"]
}'::jsonb, updated_at = now() where slug = 'ai-business-operations-manager';

-- ----------------------------------------------------------------
-- 3. agent_task_assignments: repoint agent_id at the real registry
-- ----------------------------------------------------------------
-- The existing FK targets public.workforce_agents(id), a table with
-- zero rows, which made the assignments table unwritable for every
-- real agent identity. Repoint it at public.ai_agents(id) — the
-- registry row of the agent slug the platform actually assigns work
-- to. Guarded so a re-run (or a twin direct application) is a no-op
-- once the FK already targets ai_agents.
do $$
declare
  current_target text;
begin
  select ccu.table_name into current_target
  from information_schema.table_constraints tc
  join information_schema.constraint_column_usage ccu
    on ccu.constraint_name = tc.constraint_name
  where tc.constraint_type = 'FOREIGN KEY'
    and tc.table_schema = 'public'
    and tc.table_name = 'agent_task_assignments'
    and tc.constraint_name = 'agent_task_assignments_agent_id_fkey';
  if current_target is distinct from 'ai_agents' then
    alter table public.agent_task_assignments
      drop constraint if exists agent_task_assignments_agent_id_fkey;
    alter table public.agent_task_assignments
      add constraint agent_task_assignments_agent_id_fkey
      foreign key (agent_id) references public.ai_agents(id) on delete set null;
  end if;
end $$;

-- ----------------------------------------------------------------
-- 4. ai_agent_status: widen the CHECK vocabulary to the real team
-- ----------------------------------------------------------------
-- agent_type gains PARIS (the 'PARS' value is kept for history) and
-- ELLIS; status gains the watchdog-derived 'idle' and 'error'.
-- Guarded drops/adds keep the file idempotent.
alter table public.ai_agent_status
  drop constraint if exists ai_agent_status_agent_type_check;
alter table public.ai_agent_status
  drop constraint if exists ai_agent_status_status_check;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.ai_agent_status'::regclass
      and conname = 'ai_agent_status_agent_type_check'
  ) then
    alter table public.ai_agent_status
      add constraint ai_agent_status_agent_type_check
      check (agent_type = any (array['PARS','PARIS','ELLIE','ELLIS','LIZZY','ZORA','ROUTER']));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.ai_agent_status'::regclass
      and conname = 'ai_agent_status_status_check'
  ) then
    alter table public.ai_agent_status
      add constraint ai_agent_status_status_check
      check (status = any (array['active','busy','offline','idle','error']));
  end if;
end $$;
