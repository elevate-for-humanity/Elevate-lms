-- Unified AI Engineering Team registry reconciliation
-- (owner-adopted spec, Jan 1, 2027; side-by-side audit of the same day).
--
-- What the live registry actually held before this migration
-- (production read, Jan 1, 2027, ~13:52Z):
--   * 14 ai_agents rows, every one status='idle' (a static seed
--     value — no derivation existed for ELLIE/ZORA at all, and the
--     PARIS/LIZZY watchdogs could only ever write 'error' or
--     'idle'; the code half of that cure lands with this change).
--   * PARIS registered as role 'public_guide' with public-guide
--     capabilities only — none of the engineering-orchestration
--     capabilities the repair engine actually exercises.
--   * LIZZY registered as 'platform_operations' with NO creative /
--     production capabilities, though the adopted spec makes her
--     the creative and digital production engineer (she keeps the
--     operations capabilities she demonstrably exercises too).
--   * ZORA's capabilities stopped at compliance review — none of
--     the testing / certification capabilities her lane performs.
--   * ELLIS — the dedicated infrastructure/database engineer the
--     adopted spec separates from ELLIE (spec §14 reconciliation)
--     — had NO registry row at all.
--
-- This migration reconciles the registry DATA to the adopted spec.
-- Role keys are deliberately NOT renamed: production code resolves
-- lanes by the existing role strings (lib/devstudio/os/task-runner.ts
-- maps 'public_guide' -> PARIS and 'platform_operations' -> LIZZY),
-- so the spec role for each agent is recorded in metadata.spec_role
-- alongside the capabilities the agent actually exercises. The
-- code-level persona split (public guide surface vs privileged
-- orchestration surface) is tracked as an open item in the audit
-- record; nothing in this migration pretends it is done.

-- 1. ELLIS — create the missing dedicated infrastructure identity.
insert into public.ai_agents (
  name, slug, role, status, description, capabilities, permissions,
  model_hint, voice_enabled, voice_type, tools, metrics, metadata
) values (
  'ELLIS',
  'ellis',
  'infrastructure_engineering',
  'idle',
  'Dedicated infrastructure and database engineer: Supabase and PostgreSQL integrity, Google Cloud runtime, authentication, APIs and integrations, row-level security and tenant isolation, AI infrastructure, reliability, and cost control.',
  '["supabase","postgresql","schema_validation","google_cloud","cloud_run","authentication","api_reliability","integrations","row_level_security","tenant_isolation","ai_infrastructure","reliability","cost_control","deployment_support"]'::jsonb,
  '{}'::jsonb,
  'cloudflare:@cf/meta/llama-4-scout-17b-16e-instruct',
  false,
  'professional',
  '{}'::text[],
  '{}'::jsonb,
  '{"agent_id":"ELLIS","canonical":true,"spec_role":"infrastructure_database_engineer","spec_adopted":"2027-01-01"}'::jsonb
)
on conflict (slug) do update set
  role = excluded.role,
  description = excluded.description,
  capabilities = excluded.capabilities,
  metadata = public.ai_agents.metadata || excluded.metadata,
  updated_at = now();

-- 2. PARIS — record the chief-orchestrator spec role and the
--    engineering capabilities the repair engine actually exercises,
--    alongside the public-guide capabilities this row also serves.
update public.ai_agents set
  description = 'Chief AI systems architect and orchestrator of the unified engineering team (repair orchestration, root-cause analysis, agent coordination, release coordination), and the platform''s public guide, business interviewer, and learner coach.',
  capabilities = '["business_interview","website_builder","learner_coaching","navigation","career_guidance","repair_orchestration","root_cause_analysis","task_decomposition","agent_coordination","dependency_reconciliation","release_coordination","repair_ledger","production_verification"]'::jsonb,
  metadata = metadata || '{"spec_role":"chief_orchestrator","spec_adopted":"2027-01-01","spec_surfaces":["public_guide","engineering_orchestration"]}'::jsonb,
  updated_at = now()
where slug = 'paris';

-- 3. ELLIE — education/LMS spec role; capabilities extended to the
--    full education surface she owns (course builder, simulations,
--    workbooks, dashboards, enrollment, video, certifications,
--    accessibility, learning analytics).
update public.ai_agents set
  description = 'Education and LMS specialist: courses and curriculum, simulations, workbooks, student dashboards, enrollment workflows, video learning, certifications, accessibility, and learning analytics.',
  capabilities = '["course_generation","curriculum_design","adaptive_learning","assessment_design","remediation","course_builder","simulations","workbooks","student_dashboards","enrollment_workflows","video_learning","certifications","accessibility","learning_analytics"]'::jsonb,
  metadata = metadata || '{"spec_role":"education_lms_specialist","spec_adopted":"2027-01-01"}'::jsonb,
  updated_at = now()
where slug = 'ellie';

-- 4. LIZZY — creative/production spec role; capabilities extended
--    with the creative and digital production surface (website
--    creation, design, media, commercial production, interactive
--    content, marketing pages, SEO, media repair) alongside the
--    platform-operations capabilities she demonstrably exercises.
update public.ai_agents set
  description = 'Creative and digital production engineer (website creation, design, media, video and commercial production, interactive content, marketing pages, SEO) and platform operations agent for records, workflows, deployments, and lifecycle operations.',
  capabilities = '["administration","workflow_execution","deployment_diagnostics","reporting","lifecycle_operations","website_creation","web_design","responsive_design","media_production","commercial_production","interactive_content","marketing_pages","seo","media_repair"]'::jsonb,
  metadata = metadata || '{"spec_role":"creative_production_engineer","spec_adopted":"2027-01-01"}'::jsonb,
  updated_at = now()
where slug = 'lizzy';

-- 5. ZORA — independent QA/security/certification spec role;
--    capabilities extended with the testing and production
--    certification surface her verdicts already exercise. Her
--    certification authority is unchanged and unweakened: nothing
--    here grants any other agent her signature, and the
--    compliance_events verdict+signature columns remain the only
--    certification record.
update public.ai_agents set
  description = 'Independent QA, security, and production certification director: testing across unit, integration, regression, end-to-end, browser, device, security, privacy, payment, and accessibility areas; production verification and release certification; compliance, evidence, and audit.',
  capabilities = '["compliance","evidence_review","policy_analysis","claim_verification","audit_preparation","unit_testing","integration_testing","regression_testing","end_to_end_testing","browser_testing","device_testing","security_testing","privacy_testing","payment_testing","accessibility_testing","production_verification","release_certification","continuous_monitoring"]'::jsonb,
  metadata = metadata || '{"spec_role":"independent_qa_security_certification","spec_adopted":"2027-01-01"}'::jsonb,
  updated_at = now()
where slug = 'zora';
