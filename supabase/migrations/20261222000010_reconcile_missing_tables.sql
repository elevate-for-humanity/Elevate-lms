-- Reconcile 143 public tables missing from the live schema.
-- Source definitions come from each table's first migration in 13-missing-detail.tsv.
-- Common source DDL defects were corrected for PostgreSQL syntax.
BEGIN;

-- Required enum/type dependencies
-- Type dependency: admissions_decision (source: supabase/migrations/20260723000001_paris_zora_workflow.sql)
DO $$ BEGIN
  CREATE TYPE public.admissions_decision AS ENUM (
  'PENDING',
  'CONDITIONAL_ACCEPTANCE',
  'ACCEPTED',
  'WAITLISTED',
  'REFERRED',
  'REJECTED'
);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
-- Type dependency: application_document_status (source: supabase/migrations/20260723000001_paris_zora_workflow.sql)
DO $$ BEGIN
  CREATE TYPE public.application_document_status AS ENUM (
  'REQUIRED',
  'REQUESTED',
  'UPLOADED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'EXPIRED',
  'WAIVED'
);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
-- Type dependency: application_workflow_status (source: supabase/migrations/20260723000001_paris_zora_workflow.sql)
DO $$ BEGIN
  CREATE TYPE public.application_workflow_status AS ENUM (
  'DRAFT',
  'ELIGIBILITY_REVIEW',
  'DOCUMENTS_REQUIRED',
  'FUNDING_REVIEW',
  'ADMISSIONS_REVIEW',
  'CONDITIONALLY_ACCEPTED',
  'ACCEPTED',
  'PAYMENT_REQUIRED',
  'READY_TO_ENROLL',
  'ENROLLED',
  'WAITLISTED',
  'REFERRED',
  'REJECTED',
  'WITHDRAWN'
);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
-- Type dependency: application_workflow_type (source: supabase/migrations/20260723000001_paris_zora_workflow.sql)
DO $$ BEGIN
  CREATE TYPE public.application_workflow_type AS ENUM (
  'STUDENT',
  'APPRENTICE',
  'TESTING_CANDIDATE'
);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
-- Type dependency: funding_case_status (source: supabase/migrations/20260723000001_paris_zora_workflow.sql)
DO $$ BEGIN
  CREATE TYPE public.funding_case_status AS ENUM (
  'NOT_STARTED',
  'SCREENING',
  'DOCUMENTS_REQUIRED',
  'SUBMITTED',
  'APPROVED',
  'PARTIALLY_APPROVED',
  'DENIED',
  'EXPIRED'
);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
-- Type dependency: funding_type (source: supabase/migrations/20260723000001_paris_zora_workflow.sql)
DO $$ BEGIN
  CREATE TYPE public.funding_type AS ENUM (
  'WIOA',
  'WORKFORCE_READY_GRANT',
  'VOCATIONAL_REHABILITATION',
  'EMPLOYER_SPONSORSHIP',
  'APPRENTICESHIP',
  'GRANT',
  'SELF_PAY',
  'BNPL',
  'PAYMENT_PLAN',
  'OTHER'
);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
-- Type dependency: workflow_actor_type (source: supabase/migrations/20260723000001_paris_zora_workflow.sql)
DO $$ BEGIN
  CREATE TYPE public.workflow_actor_type AS ENUM (
  'APPLICANT',
  'PARIS',
  'ZORA',
  'RECRUITER',
  'ADMISSIONS',
  'FINANCE',
  'COMPLIANCE',
  'PROGRAM_HOLDER',
  'SYSTEM'
);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
-- Type dependency: workflow_task_priority (source: supabase/migrations/20260723000001_paris_zora_workflow.sql)
DO $$ BEGIN
  CREATE TYPE public.workflow_task_priority AS ENUM (
  'LOW',
  'NORMAL',
  'HIGH',
  'URGENT'
);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
-- Type dependency: workflow_task_status (source: supabase/migrations/20260723000001_paris_zora_workflow.sql)
DO $$ BEGIN
  CREATE TYPE public.workflow_task_status AS ENUM (
  'OPEN',
  'IN_PROGRESS',
  'BLOCKED',
  'COMPLETED',
  'CANCELLED'
);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Tables (foreign-key dependencies first)
-- Source: supabase/migrations/20260901071153_reconcile_approved_host_shop_portals.sql
create temporary table IF NOT EXISTS _approved_host_partners on commit drop as
select p.id
from public.partners p
where p.approval_status = 'approved'
  and p.status = 'active'
  and p.is_active is not false
  and concat_ws(' ', p.partner_type, p.program_type, p.programs::text)
      ~* '(barber|cosmet|nail|esthetic|salon|shop|training_site)'
  and concat_ws(' ', p.name, p.contact_email)
      !~* '(\[qa|qa e2e|test@|@test\.|@example\.|\.invalid|ffff|gggg|qwfh|gert|fvsdf)';

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.admin_audit_log (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  action text,
  details jsonb,
  ip_address text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260213000001_missing_component_tables.sql
CREATE TABLE IF NOT EXISTS public.admin_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid,
  title text NOT NULL,
  message text,
  type text DEFAULT 'info',
  read boolean DEFAULT false,
  created_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20261212234131_skip_qa_application_submission.sql
create temporary table IF NOT EXISTS admission_probe(type text, payload jsonb) on commit drop;

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.agent_workflows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    description TEXT,
    workflow_type TEXT NOT NULL CHECK (workflow_type IN (
        'sequential', 'parallel', 'debate', 'review', 'ensemble', 'hierarchy'
    )),
    steps JSONB NOT NULL DEFAULT '[]',
    agent_ids UUID[] NOT NULL,
    routing_config JSONB DEFAULT '{}',
    is_active BOOLEAN DEFAULT true,
    version INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
create table if not exists public.ai_agent_status (
  id uuid primary key default gen_random_uuid(),
  
  agent_type text not null,
    check (agent_type in ('PARS', 'ELLIE', 'LIZZY', 'ZORA', 'ROUTER')),
  
  status text not null,
    check (status in ('active', 'busy', 'offline')),
  
  load_percent numeric(5,2) not null default 0,
  
  active_tasks integer not null default 0,
  
  metadata jsonb default '{}'::jsonb,
  
  created_at timestamptz not null default now()
);

-- Source: supabase/migrations/20260817061000_ai_evaluation_regression_domain.sql
create table if not exists public.ai_eval_failures (
  id uuid primary key default gen_random_uuid(),
  result_id uuid not null references public.ai_eval_results(id) on delete cascade,
  priority text not null check (priority in ('P0', 'P1', 'P2', 'P3', 'P4')),
  code text not null,
  message text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
CREATE TABLE IF NOT EXISTS public.ai_interview_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES public.ai_interview_sessions(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  
   
  career_goals TEXT[],
  expressed_interests TEXT[],
  
   
  goal_clarity INTEGER CHECK (goal_clarity BETWEEN 1 AND 5),
  experience_level INTEGER CHECK (experience_level BETWEEN 1 AND 5),
  readiness_score INTEGER CHECK (readiness_score BETWEEN 1 AND 5),
  funding_indicators INTEGER CHECK (funding_indicators BETWEEN 1 AND 5),
  
   
  barriers TEXT[],
  barrier_notes TEXT,
  
   
  recommended_programs TEXT[],
  recommended_next_steps TEXT,
  recommended_contact TEXT,
  
   
  overall_recommendation TEXT CHECK (overall_recommendation IN ('immediate_enrollment', 'pre_enrollment_prep', 'exploration', 'not_ready')),
  readiness_summary TEXT,
  
   
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
CREATE TABLE IF NOT EXISTS public.ai_interview_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES public.ai_interview_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('system', 'assistant', 'user')),
  content TEXT NOT NULL,
  message_order INTEGER,
  assessment_data JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.ai_model_configs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('openai', 'anthropic', 'google', 'groq', 'local', 'ollama')),
    model_id TEXT NOT NULL,
    endpoint TEXT,
    api_key_ref TEXT,
    capabilities TEXT[] DEFAULT '{}',
    max_tokens INTEGER DEFAULT 4096,
    temperature_range JSONB DEFAULT '{"min": 0, "max": 2}',
    cost_per_1k_input FLOAT DEFAULT 0,
    cost_per_1k_output FLOAT DEFAULT 0,
    is_active BOOLEAN DEFAULT true,
    priority INTEGER DEFAULT 100,
    config JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260817061000_ai_evaluation_regression_domain.sql
create table if not exists public.ai_traces (
  id uuid primary key default gen_random_uuid(),
  trace_id text not null unique,
  workflow text not null,
  provider text,
  model text,
  status text not null check (status in ('started', 'succeeded', 'failed')),
  duration_ms integer,
  request jsonb not null default '{}'::jsonb,
  response jsonb not null default '{}'::jsonb,
  error jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
create table if not exists public.ai_webhooks (
  id uuid primary key default gen_random_uuid(),
  
  name text not null,
  
  url text not null,
  
  event_types text[] not null,
  
  secret text not null,
  
  enabled boolean not null default true,
  
  headers jsonb default '{}'::jsonb,
  
  metadata jsonb default '{}'::jsonb,
  
  created_by uuid,
  
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.alert_notifications (
  id bigint,
  alert_type text,
  severity text,
  title text,
  message text,
  related_log_id bigint,
  related_url text,
  sent boolean,
  sent_at text,
  sent_to text,
  acknowledged boolean,
  acknowledged_by bigint,
  acknowledged_at text,
  action_required boolean,
  action_taken text,
  action_taken_by bigint,
  action_taken_at text,
  created_at text DEFAULT now(),
  updated_at text DEFAULT now()
);

-- Source: supabase/migrations/20260527000003_apprentice_document_system.sql
CREATE TABLE IF NOT EXISTS public.apprentice_documents (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id          UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  document_type_id    UUID REFERENCES public.apprentice_document_types(id),
  program_slug        TEXT NOT NULL DEFAULT 'barber-apprenticeship',
  document_type       TEXT NOT NULL,           
  file_name           TEXT NOT NULL,
  file_path           TEXT NOT NULL,           
  file_url            TEXT,                    
  file_size_bytes     INTEGER,
  mime_type           TEXT,
  status              TEXT NOT NULL DEFAULT 'pending',
                      CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  rejection_reason    TEXT,
  reviewed_by         UUID REFERENCES auth.users(id),
  reviewed_at         TIMESTAMPTZ,
  uploaded_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.apprentice_hour_totals (
  apprentice_application_id uuid,
  total_accepted_hours numeric,
  total_pending_hours numeric,
  host_shop_hours numeric,
  transfer_hours numeric,
  approved_entry_count bigint,
  pending_entry_count bigint,
  pending_review_count bigint
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.apprentice_hours_by_shop (
  apprentice_application_id uuid,
  host_shop_application_id uuid,
  approved_hours numeric,
  pending_hours numeric,
  first_entry_date date,
  last_entry_date date
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.apprentice_hours_by_source (
  apprentice_application_id uuid,
  source_type text,
  accepted_hours numeric,
  pending_hours numeric,
  entry_count bigint
);

-- Source: supabase/migrations/20260227000004_schema_governance_baseline_batch2.sql
CREATE TABLE IF NOT EXISTS public.apprentice_hours_log (
  id UUID PRIMARY KEY NOT NULL DEFAULT gen_random_uuid(),
  user_id UUID,
  action TEXT,
  details JSONB,
  ip_address TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  description TEXT,
  funding_phase TEXT,
  hour_type TEXT,
  logged_date TIMESTAMPTZ,
  minutes INTEGER DEFAULT 0,
  status TEXT,
  verified_by TEXT
);

-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE TABLE IF NOT EXISTS public.apprentice_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID REFERENCES auth.users(id),
  student_name TEXT,
  program_id UUID,
  employer_id UUID,
  employer_name TEXT,
  mentor_name TEXT,
  ojl_hours_required INTEGER DEFAULT 2000,
  ojl_hours_completed INTEGER DEFAULT 0,
  rti_hours_required INTEGER DEFAULT 144,
  rti_hours_completed INTEGER DEFAULT 0,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'completed', 'suspended', 'withdrawn')),
  rapids_enrollment_date DATE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.apprenticeship_enrollments (
  id uuid DEFAULT gen_random_uuid(),
  student_id uuid,
  program_id uuid,
  employer_name text,
  supervisor_name text,
  start_date date,
  status text,
  total_hours_required bigint,
  total_hours_completed numeric,
  created_at timestamptz DEFAULT now(),
  employer_id uuid,
  site_id uuid
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.assessment_definitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    description TEXT,
    assessment_type TEXT NOT NULL CHECK (assessment_type IN (
        'quiz', 'exam', 'project', 'practical', 'portfolio', 'self_assessment'
    )),
    questions JSONB DEFAULT '[]',
    passing_score FLOAT DEFAULT 70,
    time_limit_minutes INTEGER,
    allowed_attempts INTEGER,
    competency_ids UUID[] DEFAULT '{}',
    rubric JSONB,
    version INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.cash_advance_applications (
  id uuid DEFAULT gen_random_uuid(),
  approved boolean,
  approved_amount text,
  email text,
  epstax text,
  first_name text,
  jpg text,
  last_name text,
  monthly_income text,
  requested_amount text,
  status text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.cash_advances (
  id uuid DEFAULT gen_random_uuid(),
  student_id uuid,
  amount numeric,
  status text,
  requested_at timestamptz,
  approved_at timestamptz,
  approved_by uuid,
  disbursed_at timestamptz,
  repayment_status text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE TABLE IF NOT EXISTS public.cmi_assignments (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id   UUID        NOT NULL REFERENCES public.cmi_enrollments(id) ON DELETE CASCADE,
  course_id       UUID        REFERENCES public.courses(id) ON DELETE SET NULL,
  module_id       UUID        REFERENCES public.modules(id) ON DELETE SET NULL,
  lesson_id       UUID        REFERENCES public.lessons(id) ON DELETE SET NULL,
  assigned_by     UUID        REFERENCES public.profiles(id),
  assigned_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  due_date        TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  status          TEXT        NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'completed', 'overdue')),
  order_index     INTEGER     DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE TABLE IF NOT EXISTS public.cmi_attempts (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id   UUID        NOT NULL REFERENCES public.cmi_enrollments(id) ON DELETE CASCADE,
  lesson_id       UUID        REFERENCES public.lessons(id) ON DELETE SET NULL,
  quiz_id         UUID,
  student_id      UUID        NOT NULL REFERENCES public.cmi_students(id) ON DELETE CASCADE,
  attempt_number  INTEGER     NOT NULL DEFAULT 1,
  score_raw       NUMERIC(5,2),
  score_pct       NUMERIC(5,2),
  passed          BOOLEAN,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at    TIMESTAMPTZ,
  time_spent_secs INTEGER,
  responses       JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE TABLE IF NOT EXISTS public.cmi_compliance_records (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id      UUID        NOT NULL REFERENCES public.cmi_students(id) ON DELETE CASCADE,
  enrollment_id   UUID        REFERENCES public.cmi_enrollments(id) ON DELETE SET NULL,
  requirement     TEXT        NOT NULL,
  requirement_type TEXT       NOT NULL,
  met             BOOLEAN     NOT NULL DEFAULT FALSE,
  evidence        JSONB,
  verified_by     UUID        REFERENCES public.profiles(id),
  verified_at     TIMESTAMPTZ,
  due_date        TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE TABLE IF NOT EXISTS public.cmi_instructor_reports (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id      UUID        NOT NULL REFERENCES public.cmi_students(id) ON DELETE CASCADE,
  instructor_id   UUID        NOT NULL REFERENCES public.profiles(id),
  enrollment_id   UUID        REFERENCES public.cmi_enrollments(id) ON DELETE SET NULL,
  report_type     TEXT        NOT NULL,
  report_data     JSONB,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE TABLE IF NOT EXISTS public.cmi_lesson_progress (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id   UUID        NOT NULL REFERENCES public.cmi_enrollments(id) ON DELETE CASCADE,
  lesson_id       UUID        NOT NULL REFERENCES public.lessons(id) ON DELETE CASCADE,
  student_id      UUID        NOT NULL REFERENCES public.cmi_students(id) ON DELETE CASCADE,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at    TIMESTAMPTZ,
  completion_pct  NUMERIC(5,2) DEFAULT 0,
  status          TEXT        NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'completed')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(enrollment_id, lesson_id)
);

-- Source: supabase/migrations/20260328000001_partner_org_model.sql
CREATE TABLE IF NOT EXISTS public.cohort_enrollments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cohort_id         uuid NOT NULL REFERENCES cohorts(id) ON DELETE CASCADE,
  learner_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  enrollment_status text NOT NULL DEFAULT 'enrolled' CHECK (enrollment_status IN (
    'invited','enrolled','active','completed','withdrawn','no_show'
  )),
  enrolled_at       timestamptz NOT NULL DEFAULT now(),
  completed_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cohort_id, learner_id)
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.competency_definitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    category TEXT,
    level TEXT CHECK (level IN ('introductory', 'intermediate', 'advanced', 'expert')),
    assessment_methods JSONB DEFAULT '[]',
    prerequisites UUID[] DEFAULT '{}',
    related_standards JSONB DEFAULT '[]',
    version INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.compliance_documents (
  id uuid DEFAULT gen_random_uuid(),
  description text,
  elevateforhumanity text,
  status text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.compliance_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    description TEXT,
    rule_type TEXT NOT NULL CHECK (rule_type IN (
        'validation', 'format', 'completeness', 'accuracy', 'safety', 'regulatory'
    )),
    domain TEXT,
    rule_definition JSONB NOT NULL,
    severity TEXT DEFAULT 'error' CHECK (severity IN ('error', 'warning', 'info')),
    is_active BOOLEAN DEFAULT true,
    version INTEGER DEFAULT 1,
    effective_date TIMESTAMPTZ,
    expiration_date TIMESTAMPTZ,
    source_url TEXT,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.confidence_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_type TEXT NOT NULL,
    source_id TEXT NOT NULL,
    overall_score FLOAT NOT NULL,
    component_scores JSONB DEFAULT '{}',
    evidence_count INTEGER DEFAULT 0,
    validation_count INTEGER DEFAULT 0,
    model_confidence FLOAT,
    deterministic_confidence FLOAT,
    human_confidence FLOAT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260201900000_add_missing_tables.sql
CREATE TABLE IF NOT EXISTS public.copilot_deployments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  copilot_type TEXT NOT NULL CHECK (copilot_type IN ('ai_tutor', 'admin_assistant', 'support_bot')),
  status TEXT NOT NULL DEFAULT 'deploying' CHECK (status IN ('deploying', 'active', 'stopped', 'failed')),
  config JSONB DEFAULT '{}',
  deployed_at TIMESTAMPTZ DEFAULT NOW(),
  deployed_by UUID REFERENCES auth.users(id),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.course_definitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    description TEXT,
    category TEXT,
    provider TEXT,
    accreditation_info JSONB,
    clock_hours FLOAT,
    competency_mapping JSONB DEFAULT '{}',
    approval_status TEXT DEFAULT 'draft' CHECK (approval_status IN (
        'draft', 'pending_review', 'approved', 'rejected', 'expired'
    )),
    approval_documents JSONB DEFAULT '[]',
    version INTEGER DEFAULT 1,
    is_published BOOLEAN DEFAULT false,
    metadata JSONB DEFAULT '{}',
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260820054000_trust_procurement_demo_foundation.sql
create table if not exists public.demo_personas (
  id uuid primary key default gen_random_uuid(),
  persona_key text not null unique,
  role text not null check (role in ('student','apprentice','employer','partner','vr_counselor','workforce_board','admin')),
  display_name text not null,
  organization_name text,
  scenario text,
  synthetic boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint demo_personas_must_be_synthetic check (synthetic = true)
);

-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create table if not exists public.deployment_records (
  id uuid primary key default gen_random_uuid(),

  organization_id uuid not null,

  service text not null,
  environment text not null default 'production',
    check (environment in ('development', 'staging', 'production')),

  commit_sha text not null,
  branch text,
  message text,

  status text not null default 'pending',
    check (status in (
      'pending',
      'building',
      'deployed',
      'verified',
      'failed',
      'rolled_back'
    )),

  build_logs text,
  deployment_url text,
  health_check_url text,

  triggered_by uuid not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE TABLE IF NOT EXISTS public.employee_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  priority TEXT DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'completed')),
  due_date DATE,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260707000001_critical_missing_tables.sql
CREATE TABLE IF NOT EXISTS public.employer_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employer_id UUID REFERENCES public.employers(id),
    document_type TEXT,
    file_url TEXT,
    uploaded_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260608000003_fix_hyphenated_tables_missing_tables_rls_indexes.sql
CREATE TABLE IF NOT EXISTS public.enrollment_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.evidence_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_type TEXT NOT NULL CHECK (source_type IN (
        'ai_generated', 'code_execution', 'simulation', 'document',
        'rule_validation', 'human_review', 'reference', 'test_result'
    )),
    source_id TEXT,
    evidence_type TEXT NOT NULL,
    evidence_content JSONB NOT NULL,
    confidence_score FLOAT,
    validation_status TEXT DEFAULT 'pending' CHECK (validation_status IN (
        'pending', 'valid', 'invalid', 'uncertain'
    )),
    validation_method TEXT,
    related_evidence UUID[] DEFAULT '{}',
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE TABLE IF NOT EXISTS public.fssa_budget (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  fiscal_year     TEXT        NOT NULL,    
  quarter         TEXT        CHECK (quarter IN ('Q1','Q2','Q3','Q4')),
  category        TEXT        NOT NULL,    
  line_item       TEXT        NOT NULL,
  budgeted_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  expended_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  encumbered      NUMERIC(12,2) NOT NULL DEFAULT 0,
  notes           TEXT,
  entered_by      UUID        REFERENCES auth.users(id) ON DELETE SET NULL
);

-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE TABLE IF NOT EXISTS public.fssa_participants (
  id                    UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),

   
  first_name            TEXT        NOT NULL,
  last_name             TEXT        NOT NULL,
  email                 TEXT,
  phone                 TEXT,
  date_of_birth         DATE,
  ssn_last4             TEXT,        

   
  case_number           TEXT,        
  county                TEXT,
  snap_eligible         BOOLEAN     NOT NULL DEFAULT true,
  snap_et_enrolled_at   TIMESTAMPTZ,
  snap_et_exited_at     TIMESTAMPTZ,
  exit_reason           TEXT        CHECK (exit_reason IN (
                          'employed', 'training_complete', 'voluntary_exit',
                          'non_compliance', 'ineligible', 'other'
                        )),

   
  program_id            UUID        REFERENCES public.programs(id) ON DELETE SET NULL,
  cohort_id             UUID,
  enrollment_status     TEXT        NOT NULL DEFAULT 'active',
                          CHECK (enrollment_status IN ('pending','active','completed','exited')),

   
  employed_at_exit      BOOLEAN,
  employer_name         TEXT,
  hourly_wage           NUMERIC(8,2),
  hours_per_week        INT,
  job_title             TEXT,
  employment_start_date DATE,

   
  barriers              JSONB       DEFAULT '[]',   
  support_services      JSONB       DEFAULT '[]',   

   
  case_notes            TEXT,
  intake_completed_at   TIMESTAMPTZ,
  intake_staff_id       UUID        REFERENCES auth.users(id) ON DELETE SET NULL
);

-- Source: supabase/migrations/20260707000001_critical_missing_tables.sql
CREATE TABLE IF NOT EXISTS public.handbooks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    content TEXT,
    version TEXT,
    effective_date DATE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.indiana_alerts_sent (
  id uuid DEFAULT gen_random_uuid(),
  program_holder_id uuid,
  alert_type text,
  alert_level text,
  subject text,
  body text,
  channels text,
  sent_at timestamptz
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.indiana_enforcement_actions (
  id uuid DEFAULT gen_random_uuid(),
  program_holder_id uuid,
  action text,
  reason text,
  effective_date date,
  notification_sent boolean,
  created_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.indiana_hour_categories (
  id uuid DEFAULT gen_random_uuid(),
  code text,
  name text,
  description text,
  hour_type text,
  min_hours numeric,
  max_hours numeric,
  created_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.indiana_timeclock_daily_export (
  apprentice_id uuid,
  partner_id uuid,
  site_id uuid,
  program_id text,
  work_date date,
  week_ending date,
  clock_in_at timestamptz,
  lunch_start_at timestamptz,
  lunch_end_at timestamptz,
  clock_out_at timestamptz,
  paid_hours numeric,
  recorded_hours numeric,
  max_hours_per_week numeric,
  status text,
  verified_by uuid,
  verified_at timestamptz,
  submitted_by uuid,
  submitted_at timestamptz,
  notes text,
  tasks_completed text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  auto_clocked_out boolean,
  auto_clock_out_reason text
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.indiana_timeclock_weekly_summary_export (
  apprentice_id uuid,
  partner_id uuid,
  program_id text,
  week_ending date,
  max_hours_per_week numeric,
  total_recorded_hours numeric,
  verified_hours numeric,
  entry_count bigint
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.job_opportunities (
  id uuid DEFAULT gen_random_uuid(),
  employer_id uuid,
  title text,
  description text,
  location text,
  salary_range text,
  job_type text,
  status text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.knowledge_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    content TEXT NOT NULL,
    entry_type TEXT NOT NULL CHECK (entry_type IN (
        'documentation', 'standard', 'regulation', 'reference',
        'guide', 'example', 'faq', 'tutorial', 'policy'
    )),
    domain TEXT,
    category TEXT,
    tags TEXT[] DEFAULT '{}',
    source_type TEXT,
    source_url TEXT,
    authority TEXT,
    effective_date TIMESTAMPTZ,
    version INTEGER DEFAULT 1,
    is_published BOOLEAN DEFAULT false,
    metadata JSONB DEFAULT '{}',
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260711000001_curriculum_licensing_tables.sql
CREATE TABLE IF NOT EXISTS public.license_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id UUID REFERENCES curriculum_licenses(id) ON DELETE CASCADE,
  change_type TEXT NOT NULL CHECK (change_type IN ('version', 'renewal', 'upgrade', 'downgrade', 'cancellation', 'seats')),
  old_value TEXT,
  new_value TEXT,
  changed_by TEXT,
  changed_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create table if not exists public.media_asset_references (
  id uuid primary key default gen_random_uuid(),

  media_asset_id uuid not null references media_assets(id) on delete cascade,

  referenced_by_type text not null,
  referenced_by_id uuid not null,

  reference_context jsonb default '{}'::jsonb,

  created_at timestamptz not null default now()
);

-- Source: supabase/migrations/20260821180500_media_director_provenance.sql
create table if not exists public.media_characters (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid null,
  name text not null,
  reference_image_url text null,
  appearance_prompt text null,
  voice_id text null,
  created_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.module_progress (
  id uuid DEFAULT gen_random_uuid(),
  description text,
  documents_submitted_at timestamptz,
  duration_minutes text,
  has text,
  module_id uuid,
  order_index text,
  orientation_completed_at timestamptz,
  programs text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  completed_at timestamptz
);

-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
CREATE TABLE IF NOT EXISTS public.nail_partner_applications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    applicant_name TEXT NOT NULL,
    business_name TEXT,
    email TEXT NOT NULL,
    phone TEXT,
    address TEXT,
    city TEXT,
    state TEXT,
    zip TEXT,
    license_number TEXT,
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'reviewing', 'approved', 'rejected')),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.openfoam_cases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    description TEXT,
    case_type TEXT NOT NULL CHECK (case_type IN (
        'incompressible', 'compressible', 'multiphase', 'combustion',
        'heat_transfer', 'dpm', 'dem', 'les', 'dns'
    )),
    solver TEXT NOT NULL,
    turbulence_model TEXT,
    status TEXT DEFAULT 'draft' CHECK (status IN (
        'draft', 'validated', 'submitted', 'running', 'completed', 'failed'
    )),
    case_files JSONB DEFAULT '{}',
    settings JSONB DEFAULT '{}',
    boundaries JSONB DEFAULT '[]',
    mesh_info JSONB,
    version INTEGER DEFAULT 1,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE TABLE IF NOT EXISTS public.paris_applications (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_number      TEXT UNIQUE NOT NULL,
  applicant_id            UUID NOT NULL,   
  
  program_id              UUID NOT NULL,   
  program_slug            TEXT,
  
  application_type        application_workflow_type DEFAULT 'STUDENT',
  workflow_status         application_workflow_status DEFAULT 'DRAFT',
  admissions_decision     admissions_decision DEFAULT 'PENDING',

   
  first_name              TEXT NOT NULL,
  middle_name             TEXT,
  last_name               TEXT NOT NULL,
  date_of_birth           DATE,
  email                   TEXT NOT NULL,
  phone                   TEXT NOT NULL,
  
   
  address_line_1          TEXT,
  address_line_2          TEXT,
  city                    TEXT,
  state                   TEXT,
  postal_code             TEXT,

   
  highest_education       TEXT,
  employment_status       TEXT,
  preferred_schedule      TEXT,
  desired_start_date      DATE,
  career_goal             TEXT,
  barriers                JSONB DEFAULT '[]',

   
  eligibility_answers     JSONB DEFAULT '{}',
  eligibility_score       INTEGER DEFAULT 0,
  risk_score              INTEGER DEFAULT 0,

   
  source                  TEXT DEFAULT 'direct',
  referral_code           TEXT,

   
  assigned_recruiter_id   UUID,
  assigned_at             TIMESTAMPTZ,

   
  submitted_at            TIMESTAMPTZ,
  accepted_at             TIMESTAMPTZ,
  enrolled_at             TIMESTAMPTZ,
  created_at              TIMESTAMPTZ DEFAULT NOW(),
  updated_at              TIMESTAMPTZ DEFAULT NOW(),

   
  metadata                JSONB DEFAULT '{}',

   
  CONSTRAINT valid_email CHECK (email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'),
  CONSTRAINT valid_phone CHECK (char_length(phone) >= 10)
);

-- Source: supabase/migrations/20260817000002_paris_interview_tables.sql
CREATE TABLE IF NOT EXISTS public.paris_interview_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id VARCHAR(100) UNIQUE NOT NULL,
  application_ref VARCHAR(50) NOT NULL,
  program_slug VARCHAR(100) NOT NULL,
  current_question_index INTEGER DEFAULT 0,
  responses JSONB DEFAULT '{}',
  messages JSONB DEFAULT '[]',
  status VARCHAR(30) NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'completed', 'abandoned')),
  risk_score VARCHAR(20),
  eligibility_status VARCHAR(20),
  total_score INTEGER,
  started_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE TABLE IF NOT EXISTS public.partner_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_name TEXT NOT NULL,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  partner_type TEXT NOT NULL CHECK (partner_type IN ('employer', 'barber_shop', 'school', 'agency', 'other')),
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'pending')),
  address TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create table if not exists public.platform_evaluation_definitions (
  id uuid primary key default gen_random_uuid(),

  organization_id uuid not null,

  evaluation_type text not null,
    check (evaluation_type in (
      'ai-response',
      'course-quality',
      'content-quality',
      'accessibility',
      'route',
      'workflow',
      'security',
      'performance',
      'seo'
    )),

  name text not null,
  description text,

  criteria jsonb not null default '[]'::jsonb,

  scoring_method text not null default 'threshold',
    check (scoring_method in ('threshold', 'rubric', 'comparison')),

  thresholds jsonb,

  enabled boolean not null default true,

  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create table if not exists public.platform_health_snapshots (
  id uuid primary key default gen_random_uuid(),

  capability text not null,
  status text not null,
    check (status in ('healthy', 'degraded', 'unavailable')),

  checks jsonb not null default '[]'::jsonb,

  uptime_percent numeric(5,2),
  response_time_ms integer,
  error_rate_percent numeric(5,2),

  metadata jsonb default '{}'::jsonb,

  created_at timestamptz not null default now()
);

-- Source: supabase/migrations/20260125000000_franchise_management.sql
CREATE TABLE IF NOT EXISTS public.preparer_payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  
  preparer_id UUID NOT NULL,
  office_id UUID NOT NULL,
  
   
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  
   
  returns_count INTEGER DEFAULT 0,
  gross_earnings DECIMAL(12,2) DEFAULT 0,
  deductions DECIMAL(12,2) DEFAULT 0,  
  net_earnings DECIMAL(12,2) DEFAULT 0,
  
   
  status VARCHAR(20) DEFAULT 'pending',  
  paid_at TIMESTAMPTZ,
  payment_method VARCHAR(50),  
  payment_reference VARCHAR(100),  
  
   
  approved_by UUID REFERENCES auth.users(id),
  approved_at TIMESTAMPTZ,
  
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  notes TEXT
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.program_completion_candidates (
  program_enrollment_id uuid,
  user_id uuid,
  program_id uuid,
  last_course_completed_at timestamptz,
  cohort_id uuid,
  funding_source text
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.program_course_activity (
  program_enrollment_id uuid,
  user_id uuid,
  program_id uuid,
  program_status text,
  program_enrolled_at timestamptz,
  total_required_courses bigint,
  completed_courses bigint,
  program_progress_pct numeric,
  all_courses_complete boolean,
  last_course_completed_at timestamptz
);

-- Source: supabase/migrations/20260503000006_program_operational_tables.sql
CREATE TABLE IF NOT EXISTS public.program_curriculum_modules (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id   UUID NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  topics       JSONB NOT NULL DEFAULT '[]',    
  module_order INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260503000006_program_operational_tables.sql
CREATE TABLE IF NOT EXISTS public.program_enrollment_tracks (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id       UUID NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  track_type       TEXT NOT NULL CHECK (track_type IN ('funded', 'self_pay', 'employer_paid', 'partner')),
  label            TEXT NOT NULL,
  requirement      TEXT,                     
  cost             TEXT,                     
  description      TEXT,
  apply_href       TEXT,
  available        BOOLEAN DEFAULT TRUE,
  coming_soon_msg  TEXT,
  track_order      INTEGER NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT uq_program_id_track_type_4 UNIQUE (program_id, track_type)
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.prompt_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    description TEXT,
    template TEXT NOT NULL,
    variables JSONB DEFAULT '[]',
    category TEXT,
    tags TEXT[] DEFAULT '{}',
    version INTEGER DEFAULT 1,
    is_active BOOLEAN DEFAULT true,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260820054000_trust_procurement_demo_foundation.sql
create table if not exists public.public_claim_registry (
  id uuid primary key default gen_random_uuid(),
  claim_key text not null unique,
  claim_text text not null,
  claim_category text not null check (claim_category in (
    'regulatory','partnership','credential_relationship','security','privacy',
    'accessibility','governance','operational_metric','outcome','benchmark','demo'
  )),
  scope_type text not null default 'institution' check (scope_type in ('institution','program','platform','partner','demo')),
  scope_id uuid,
  status text not null default 'draft' check (status in ('draft','pending_review','verified','rejected','expired')),
  public_claim_allowed boolean not null default false,
  evidence_type text,
  evidence_reference text,
  evidence_url text,
  methodology text,
  measurement_period_start date,
  measurement_period_end date,
  valid_from date,
  valid_through date,
  verified_at timestamptz,
  verified_by uuid,
  reviewed_at timestamptz,
  reviewed_by uuid,
  owner_user_id uuid,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint public_claim_requires_verification check (
    public_claim_allowed = false or (status = 'verified' and verified_at is not null)
  )
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.python_scripts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    description TEXT,
    code TEXT NOT NULL,
    language TEXT DEFAULT 'python' CHECK (language IN ('python', 'julia', 'r')),
    requirements JSONB DEFAULT '[]',
    input_schema JSONB,
    output_schema JSONB,
    execution_config JSONB DEFAULT '{}',
    version INTEGER DEFAULT 1,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.regression_suites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    description TEXT,
    domain TEXT,
    test_cases JSONB NOT NULL DEFAULT '[]',
    expected_failures JSONB DEFAULT '[]',
    config JSONB DEFAULT '{}',
    is_active BOOLEAN DEFAULT true,
    last_run_at TIMESTAMPTZ,
    last_run_result JSONB,
    version INTEGER DEFAULT 1,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.regulations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    jurisdiction TEXT NOT NULL,
    agency TEXT,
    regulation_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    category TEXT,
    url TEXT,
    effective_date TIMESTAMPTZ,
    requirements JSONB DEFAULT '[]',
    penalties JSONB,
    exemptions JSONB,
    related_regulations UUID[] DEFAULT '{}',
    is_active BOOLEAN DEFAULT true,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260826184500_create_runtime_errors.sql
CREATE TABLE IF NOT EXISTS public.runtime_errors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "timestamp" timestamptz NOT NULL DEFAULT now(),
  level text NOT NULL CHECK (level IN ('error', 'warning', 'info')),
  source text NOT NULL CHECK (source IN ('console', 'api', 'build', 'typescript', 'network')),
  message text NOT NULL,
  source_file text,
  line_number integer CHECK (line_number IS NULL OR line_number > 0),
  stack text,
  resolved boolean NOT NULL DEFAULT false,
  auto_fixable boolean NOT NULL DEFAULT false,
  fix_applied text,
  resolved_at timestamptz,
  resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.sandbox_workspaces (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    workspace_type TEXT NOT NULL CHECK (workspace_type IN (
        'python', 'docker', 'openfoam', 'jupyter', 'terminal'
    )),
    container_id TEXT,
    status TEXT DEFAULT 'stopped' CHECK (status IN (
        'stopped', 'starting', 'running', 'paused', 'error'
    )),
    config JSONB DEFAULT '{}',
    resources JSONB DEFAULT '{"cpu": 2, "memory_mb": 4096}',
    "current_user" UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    last_accessed TIMESTAMPTZ
);

-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
CREATE TABLE IF NOT EXISTS public.scheduled_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id),
    recipient TEXT NOT NULL,
    message TEXT NOT NULL,
    channel TEXT DEFAULT 'sms' CHECK (channel IN ('sms', 'email', 'push')),
    scheduled_at TIMESTAMPTZ NOT NULL,
    status TEXT DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'sent', 'cancelled', 'failed')),
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE TABLE IF NOT EXISTS public.sop_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  department TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('admissions', 'enrollment', 'testing', 'instructor_duties', 'apprenticeship', 'workone', 'voc_rehab', 'grants', 'billing', 'compliance')),
  description TEXT,
  content JSONB DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  version INTEGER DEFAULT 1,
  created_by UUID REFERENCES auth.users(id),
  updated_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20261125140000_fix_staff_team_page.sql
CREATE TEMP TABLE IF NOT EXISTS staff_roster_match (
  seed_name text PRIMARY KEY,
  member_id uuid NOT NULL
) ON COMMIT DROP;

-- Source: supabase/migrations/20261125140000_fix_staff_team_page.sql
CREATE TEMP TABLE IF NOT EXISTS staff_roster_seed (
  name text PRIMARY KEY,
  title text NOT NULL,
  org_role text,
  bio text,
  headshot_url text,
  image_url text,
  email text,
  credentials text[],
  display_order integer NOT NULL,
  is_active boolean NOT NULL
) ON COMMIT DROP;

-- Source: supabase/migrations/20260707000001_critical_missing_tables.sql
CREATE TABLE IF NOT EXISTS public.staff_users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id),
    department TEXT,
    position TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260707000001_critical_missing_tables.sql
CREATE TABLE IF NOT EXISTS public.staffs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id),
    role TEXT,
    department TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.standards_registry (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    standard_id TEXT NOT NULL,
    title TEXT NOT NULL,
    organization TEXT NOT NULL,
    version TEXT,
    category TEXT,
    scope TEXT,
    url TEXT,
    effective_date TIMESTAMPTZ,
    requirements JSONB DEFAULT '[]',
    compliance_checks JSONB DEFAULT '[]',
    is_active BOOLEAN DEFAULT true,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.student_applications (
  id uuid DEFAULT gen_random_uuid(),
  tenant_id uuid,
  user_id uuid,
  full_name text,
  email text,
  phone text,
  status text,
  data jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  intake jsonb,
  state text,
  state_updated_at timestamptz
);

-- Source: supabase/migrations/20260201000004_student_enrollments_canonical.sql
CREATE TABLE IF NOT EXISTS public.student_enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL,
  program_id UUID,
  program_slug TEXT,
  stripe_checkout_session_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  funding_source TEXT DEFAULT 'self_pay',
  amount_paid NUMERIC DEFAULT 0,
  region_id TEXT DEFAULT 'IN',
  transfer_hours NUMERIC DEFAULT 0,
  required_hours NUMERIC DEFAULT 1500,
  has_host_shop BOOLEAN DEFAULT false,
  host_shop_name TEXT,
  case_id UUID,
  started_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_chat_history (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  repo_id uuid,
  session_id uuid,
  messages jsonb,
  file_context text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_comments (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  repo_id uuid,
  file_path text,
  branch text,
  line_start bigint,
  line_end bigint,
  content text,
  resolved boolean,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_commit_cache (
  id uuid DEFAULT gen_random_uuid(),
  repo_id uuid,
  branch text,
  commits jsonb,
  fetched_at timestamptz
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_deploy_tokens (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  provider text,
  encrypted_token text,
  project_id text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_deployments (
  id uuid DEFAULT gen_random_uuid(),
  name text,
  description text,
  status text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_favorites (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  repo_id uuid,
  file_path text,
  line_number bigint,
  label text,
  created_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
CREATE TABLE IF NOT EXISTS public.studio_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL,
  path TEXT NOT NULL,  
  content TEXT,  
  is_directory BOOLEAN DEFAULT FALSE,
  size_bytes INTEGER DEFAULT 0,
  mime_type TEXT,
  checksum TEXT,  
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(workspace_id, path)
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_pr_tracking (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  progress_percentage numeric,
  status text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_recent_files (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  repo_id uuid,
  file_path text,
  branch text,
  accessed_at timestamptz,
  access_count bigint
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_repos (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  repo_full_name text,
  default_branch text,
  last_accessed_at timestamptz,
  is_favorite boolean,
  created_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_sessions (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  repo_id uuid,
  branch text,
  open_files jsonb,
  active_file text,
  cursor_positions jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_settings (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  theme text,
  font_size bigint,
  word_wrap boolean,
  minimap boolean,
  auto_save boolean,
  keyboard_shortcuts jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_shares (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  repo_id uuid,
  file_path text,
  branch text,
  line_start bigint,
  line_end bigint,
  share_code text,
  expires_at timestamptz,
  view_count bigint,
  created_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
CREATE TABLE IF NOT EXISTS public.studio_terminal_commands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL,
  command TEXT NOT NULL,
  output TEXT,
  exit_code INTEGER,
  started_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  duration_ms INTEGER
);

-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
CREATE TABLE IF NOT EXISTS public.studio_terminal_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'completed', 'error')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  ended_at TIMESTAMPTZ
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.studio_workflow_tracking (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  progress_percentage numeric,
  status text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
CREATE TABLE IF NOT EXISTS public.studio_workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  repo_url TEXT,  
  repo_branch TEXT DEFAULT 'main',
  settings JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  last_accessed_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, name)
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.supersonic_applications (
  id uuid DEFAULT gen_random_uuid(),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  first_name text,
  last_name text,
  email text,
  phone text,
  date_of_birth date,
  ssn_last_4 text,
  street_address text,
  city text,
  state text,
  zip_code text,
  filing_status text,
  dependents bigint,
  estimated_refund numeric,
  advance_amount numeric,
  status text,
  jotform_submission_id text,
  source text,
  notes text
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.supersonic_appointments (
  id uuid DEFAULT gen_random_uuid(),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  first_name text,
  last_name text,
  email text,
  phone text,
  appointment_date date,
  appointment_time text,
  appointment_type text,
  location text,
  status text,
  confirmation_sent boolean,
  reminder_sent boolean,
  notes text,
  internal_notes text
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.supersonic_careers (
  id uuid DEFAULT gen_random_uuid(),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  first_name text,
  last_name text,
  email text,
  phone text,
  "position" text,
  location_preference text,
  years_experience bigint,
  certifications text,
  resume_url text,
  competency_test_score bigint,
  competency_test_passed boolean,
  status text,
  interview_scheduled timestamptz,
  notes text,
  internal_notes text
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.supersonic_tax_documents (
  id uuid DEFAULT gen_random_uuid(),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  application_id uuid,
  client_email text,
  document_type text,
  file_name text,
  file_path text,
  file_size bigint,
  mime_type text,
  status text,
  ocr_extracted boolean,
  ocr_data jsonb,
  uploaded_by text,
  notes text
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.supersonic_training_keys (
  id uuid DEFAULT gen_random_uuid(),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  access_key text,
  email text,
  first_name text,
  last_name text,
  key_type text,
  expires_at timestamptz,
  max_uses bigint,
  uses_count bigint,
  is_active boolean,
  revoked_at timestamptz,
  revoked_by text,
  issued_by text,
  notes text
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.tax_applications (
  id uuid DEFAULT gen_random_uuid(),
  student_id uuid,
  tax_year bigint,
  application_type text,
  status text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260125000000_franchise_management.sql
CREATE TABLE IF NOT EXISTS public.tax_fee_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  
  office_id UUID,
  
   
  name VARCHAR(100) NOT NULL,  
  is_default BOOLEAN DEFAULT FALSE,
  
   
  base_fee_1040 DECIMAL(10,2) DEFAULT 75.00,
  base_fee_1040_ez DECIMAL(10,2) DEFAULT 50.00,
  
   
  fee_schedule_a DECIMAL(10,2) DEFAULT 25.00,  
  fee_schedule_c DECIMAL(10,2) DEFAULT 75.00,  
  fee_schedule_d DECIMAL(10,2) DEFAULT 35.00,  
  fee_schedule_e DECIMAL(10,2) DEFAULT 50.00,  
  fee_schedule_se DECIMAL(10,2) DEFAULT 25.00,  
  fee_per_w2 DECIMAL(10,2) DEFAULT 0,  
  fee_per_1099 DECIMAL(10,2) DEFAULT 15.00,  
  fee_per_dependent DECIMAL(10,2) DEFAULT 10.00,
  fee_state_return DECIMAL(10,2) DEFAULT 45.00,
  fee_eitc DECIMAL(10,2) DEFAULT 0,  
  fee_ctc DECIMAL(10,2) DEFAULT 0,  
  
   
  fee_refund_transfer DECIMAL(10,2) DEFAULT 40.00,
  fee_refund_advance DECIMAL(10,2) DEFAULT 0,  
  
   
  returning_client_discount_percent DECIMAL(5,2) DEFAULT 10.00,
  referral_discount DECIMAL(10,2) DEFAULT 20.00,
  senior_discount_percent DECIMAL(5,2) DEFAULT 10.00,
  military_discount_percent DECIMAL(5,2) DEFAULT 15.00,
  
   
  effective_from DATE NOT NULL,
  effective_to DATE,
  
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.tax_filing_applications (
  id uuid DEFAULT gen_random_uuid(),
  elevateforhumanity text,
  email text,
  fee_amount text,
  first_name text,
  jpg text,
  last_name text,
  preparer_id uuid,
  status text,
  tax_year text,
  tsx text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.tax_filings (
  id uuid DEFAULT gen_random_uuid(),
  student_id uuid,
  tax_year bigint,
  filing_type text,
  status text,
  preparer_id uuid,
  vita_site text,
  filing_date date,
  refund_amount numeric,
  documents jsonb,
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
CREATE TABLE IF NOT EXISTS public.testing_leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT,
    program_id UUID REFERENCES public.programs(id),
    exam_type TEXT,
    status TEXT DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'scheduled', 'completed', 'cancelled')),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE TABLE IF NOT EXISTS public.testing_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID REFERENCES auth.users(id),
  student_name TEXT,
  vendor TEXT NOT NULL CHECK (vendor IN ('act_workkeys', 'certiport', 'hsi', 'epa_hvac', 'hiset_hse', 'other')),
  exam_name TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled', 'failed')),
  score DECIMAL(5,2),
  passing_score DECIMAL(5,2),
  proctor_id UUID REFERENCES auth.users(id),
  notes TEXT,
  score_document_url TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260227000003_schema_governance_baseline.sql
CREATE TABLE IF NOT EXISTS public.training_enrollments (
  id UUID PRIMARY KEY NOT NULL DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  course_id UUID NOT NULL,
  status TEXT DEFAULT 'active',
  progress INTEGER DEFAULT 0,
  enrolled_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  tenant_id UUID NOT NULL,
  application_id UUID,
  program_id UUID,
  hours_completed NUMERIC DEFAULT 0,
  at_risk BOOLEAN DEFAULT false,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  cohort_id UUID,
  docs_verified BOOLEAN DEFAULT false,
  docs_verified_at TIMESTAMPTZ,
  orientation_completed_at TIMESTAMPTZ,
  documents_submitted_at TIMESTAMPTZ,
  confirmed_at TIMESTAMPTZ,
  funding_source TEXT,
  payment_method TEXT,
  program_slug TEXT,
  payment_option TEXT,
  amount_paid NUMERIC DEFAULT 0,
  stripe_checkout_session_id TEXT,
  approved_at TIMESTAMPTZ,
  approved_by UUID,
  paused_at TIMESTAMPTZ,
  pause_reason TEXT,
  agreement_signed BOOLEAN DEFAULT false,
  agreement_signed_at TIMESTAMPTZ,
  course_id_uuid UUID
);

-- Source: supabase/migrations/20260203900000_agreement_enforcement.sql
CREATE TABLE IF NOT EXISTS public.user_documents (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL,
  file_url TEXT NOT NULL,
  file_name TEXT,
  
   
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  verified_by UUID REFERENCES auth.users(id),
  verified_at TIMESTAMPTZ,
  rejection_reason TEXT,
  
   
  uploaded_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ
);

-- Source: supabase/migrations/20260227000003_schema_governance_baseline.sql
CREATE TABLE IF NOT EXISTS public.user_profiles (
  id UUID NOT NULL,
  user_id UUID,
  bio TEXT,
  avatar_url TEXT,
  phone TEXT,
  address TEXT,
  city TEXT,
  state TEXT,
  zip_code TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  email TEXT,
  employer_id UUID,
  first_name TEXT,
  full_name TEXT,
  last_name TEXT,
  program_holder_id UUID,
  role TEXT
);

-- Source: supabase/migrations/20260601000005_baseline_untracked_tables.sql
CREATE TABLE IF NOT EXISTS public.user_progress (
  id uuid DEFAULT gen_random_uuid(),
  user_id uuid,
  enrollment_id uuid,
  program_id uuid,
  total_lessons bigint,
  completed_lessons bigint,
  total_quizzes bigint,
  completed_quizzes bigint,
  total_resources bigint,
  downloaded_resources bigint,
  progress_percentage numeric,
  estimated_completion_date date,
  last_activity_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.verification_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    description TEXT,
    domain TEXT NOT NULL CHECK (domain IN (
        'courses', 'paris', 'admissions', 'compliance', 'grants',
        'apprenticeships', 'marketing', 'cfd', 'code', 'general'
    )),
    category TEXT,
    objective TEXT NOT NULL,
    required_inputs JSONB DEFAULT '[]',
    constraints JSONB DEFAULT '[]',
    expected_output JSONB,
    checker_ids UUID[] DEFAULT '{}',
    rubric_id UUID,
    reference_id UUID,
    test_case_ids UUID[] DEFAULT '{}',
    version INTEGER DEFAULT 1,
    status TEXT DEFAULT 'draft' CHECK (status IN (
        'draft', 'pending_validation', 'pending_review', 'approved', 'rejected', 'archived'
    )),
    tags TEXT[] DEFAULT '{}',
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260217000001_lms_operational_readiness.sql
CREATE TABLE IF NOT EXISTS public.video_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  lesson_id UUID NOT NULL,
  video_url TEXT,
  progress_seconds INTEGER DEFAULT 0,
  "current_time" INTEGER DEFAULT 0,
  duration INTEGER,
  completed BOOLEAN DEFAULT false,
  watch_count INTEGER DEFAULT 0,
  last_watched TIMESTAMPTZ DEFAULT NOW(),
  last_watched_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, lesson_id)
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.workflow_executions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workflow_id UUID,
    workflow_type TEXT NOT NULL,
    workflow_name TEXT,
    status TEXT DEFAULT 'running' CHECK (status IN (
        'pending', 'running', 'completed', 'failed', 'cancelled'
    )),
    steps JSONB DEFAULT '[]',
    current_step INTEGER DEFAULT 0,
    input_data JSONB DEFAULT '{}',
    output_data JSONB,
    error_message TEXT,
    started_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    created_by UUID REFERENCES auth.users(id)
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.workforce_agents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    description TEXT,
    domain TEXT NOT NULL CHECK (domain IN (
        'engineering', 'healthcare', 'grants', 'compliance',
        'marketing', 'education', 'legal', 'finance', 'operations'
    )),
    specialization TEXT,
    system_prompt TEXT NOT NULL,
    model_config JSONB DEFAULT '{}',
    tools JSONB DEFAULT '[]',
    workflows JSONB DEFAULT '[]',
    sample_tasks JSONB DEFAULT '[]',
    performance_metrics JSONB DEFAULT '{}',
    is_active BOOLEAN DEFAULT true,
    version INTEGER DEFAULT 1,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
CREATE TABLE IF NOT EXISTS public.workforce_analytics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_date DATE NOT NULL,
    report_type TEXT NOT NULL,
    metrics JSONB NOT NULL,
    period_start DATE,
    period_end DATE,
    generated_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.agent_task_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id UUID REFERENCES workforce_agents(id),
    task_name TEXT NOT NULL,
    task_description TEXT,
    input_data JSONB DEFAULT '{}',
    output_data JSONB,
    status TEXT DEFAULT 'pending' CHECK (status IN (
        'pending', 'assigned', 'in_progress', 'completed', 'failed', 'cancelled'
    )),
    priority TEXT DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
    assigned_to UUID REFERENCES auth.users(id),
    assigned_at TIMESTAMPTZ,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    execution_log JSONB DEFAULT '[]',
    error_message TEXT,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
create table if not exists public.ai_webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  
  webhook_id uuid not null references ai_webhooks(id) on delete cascade,
  
  event_id uuid not null references ai_events(id) on delete cascade,
  
  status text not null default 'pending',
    check (status in ('pending', 'delivered', 'failed')),
  
  attempts integer not null default 0,
  
  last_attempt timestamptz,
  
  response_status integer,
  
  response_body text,
  
  error text,
  
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.cfd_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID REFERENCES openfoam_cases(id),
    name TEXT NOT NULL,
    status TEXT DEFAULT 'pending' CHECK (status IN (
        'pending', 'queued', 'running', 'completed', 'failed', 'cancelled', 'timeout'
    )),
    worker_id TEXT,
    cpu_limit INTEGER DEFAULT 4,
    memory_limit_mb INTEGER DEFAULT 8192,
    time_limit_seconds INTEGER DEFAULT 3600,
    start_time TIMESTAMPTZ,
    end_time TIMESTAMPTZ,
    execution_time_seconds INTEGER,
    input_files JSONB DEFAULT '{}',
    output_log TEXT,
    residual_history JSONB DEFAULT '[]',
    field_data JSONB DEFAULT '{}',
    error_message TEXT,
    metrics JSONB DEFAULT '{}',
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.curriculum_structures (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id UUID REFERENCES course_definitions(id),
    name TEXT NOT NULL,
    description TEXT,
    structure_type TEXT CHECK (structure_type IN (
        'sequence', 'prerequisite', 'competency', 'milestone'
    )),
    items JSONB NOT NULL DEFAULT '[]',
    alignment JSONB DEFAULT '{}',
    version INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260820054000_trust_procurement_demo_foundation.sql
create table if not exists public.demo_events (
  id uuid primary key default gen_random_uuid(),
  persona_id uuid not null references public.demo_personas(id) on delete cascade,
  event_type text not null,
  event_label text not null,
  event_payload jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  synthetic boolean not null default true,
  constraint demo_events_must_be_synthetic check (synthetic = true)
);

-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create table if not exists public.deployment_events (
  id uuid primary key default gen_random_uuid(),

  deployment_id uuid not null references deployment_records(id) on delete cascade,

  event_type text not null,
    check (event_type in (
      'triggered',
      'build_started',
      'build_progress',
      'build_completed',
      'deployment_started',
      'health_check',
      'deployment_completed',
      'deployment_failed',
      'rollback_triggered',
      'rollback_completed'
    )),

  message text,
  metadata jsonb default '{}'::jsonb,

  created_at timestamptz not null default now()
);

-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE TABLE IF NOT EXISTS public.fssa_attendance (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  participant_id  UUID        NOT NULL REFERENCES public.fssa_participants(id) ON DELETE CASCADE,
  session_date    DATE        NOT NULL,
  session_type    TEXT        NOT NULL DEFAULT 'training',
                    CHECK (session_type IN ('orientation','training','lab','job_search','support','other')),
  hours_attended  NUMERIC(4,2) NOT NULL DEFAULT 0,
  present         BOOLEAN     NOT NULL DEFAULT true,
  excused         BOOLEAN     NOT NULL DEFAULT false,
  notes           TEXT,
  recorded_by     UUID        REFERENCES auth.users(id) ON DELETE SET NULL
);

-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE TABLE IF NOT EXISTS public.fssa_program_components (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  participant_id  UUID        NOT NULL REFERENCES public.fssa_participants(id) ON DELETE CASCADE,
  component_type  TEXT        NOT NULL,
                    CHECK (component_type IN (
                      'job_search','job_search_training','vocational_training',
                      'work_experience','community_service','education',
                      'self_employment','job_retention','other'
                    )),
  start_date      DATE        NOT NULL,
  end_date        DATE,
  required_hours  INT,
  completed_hours INT         NOT NULL DEFAULT 0,
  status          TEXT        NOT NULL DEFAULT 'active',
                    CHECK (status IN ('pending','active','completed','exempted','sanctioned')),
  provider_name   TEXT,
  notes           TEXT,
  assigned_by     UUID        REFERENCES auth.users(id) ON DELETE SET NULL
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.knowledge_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_id UUID REFERENCES knowledge_entries(id) NOT NULL,
    version INTEGER NOT NULL,
    content TEXT NOT NULL,
    change_summary TEXT,
    changed_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260821180500_media_director_provenance.sql
create table if not exists public.media_likeness_consents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid null,
  character_id uuid null references public.media_characters(id) on delete cascade,
  subject_name text not null,
  consent_scope text not null default 'video_generation',
  consent_status text not null default 'active' check (consent_status in ('active','revoked','expired')),
  evidence_url text null,
  granted_at timestamptz not null default now(),
  expires_at timestamptz null,
  revoked_at timestamptz null,
  created_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE TABLE IF NOT EXISTS public.paris_application_decisions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id      UUID NOT NULL REFERENCES public.paris_applications(id) ON DELETE CASCADE,
  
  decision            admissions_decision NOT NULL,
  reason              TEXT,
  conditions          JSONB DEFAULT '[]',   
  
  decided_by_id       UUID NOT NULL,
  decided_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE TABLE IF NOT EXISTS public.paris_application_documents (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id      UUID NOT NULL REFERENCES public.paris_applications(id) ON DELETE CASCADE,
  
  requirement_code    TEXT NOT NULL,   
  document_type       TEXT NOT NULL,   
  display_name        TEXT NOT NULL,
  
  status              application_document_status DEFAULT 'REQUIRED',
  
   
  storage_key         TEXT,
  file_name           TEXT,
  mime_type           TEXT,
  size_bytes          INTEGER,
  
   
  rejection_reason    TEXT,
  reviewed_by_id      UUID,
  reviewed_at         TIMESTAMPTZ,
  uploaded_at         TIMESTAMPTZ,
  expiration_date     DATE,

  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW(),

  UNIQUE(application_id, requirement_code)
);

-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE TABLE IF NOT EXISTS public.paris_application_enrollments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id      UUID NOT NULL REFERENCES public.paris_applications(id) ON DELETE CASCADE,
  
   
  enrollment_id       TEXT UNIQUE,   
  lms_user_id        TEXT,
  student_dashboard_id TEXT,
  apprentice_record_id TEXT,   
  
   
  enrolled_by_id      UUID NOT NULL,
  enrollment_payload  JSONB DEFAULT '{}',
  
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW(),

  UNIQUE(application_id)
);

-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE TABLE IF NOT EXISTS public.paris_application_notes (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id      UUID NOT NULL REFERENCES public.paris_applications(id) ON DELETE CASCADE,
  
  author_id           UUID NOT NULL,
  body                TEXT NOT NULL,
  
  is_internal         BOOLEAN DEFAULT TRUE,   
  
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE TABLE IF NOT EXISTS public.paris_funding_cases (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id      UUID NOT NULL REFERENCES public.paris_applications(id) ON DELETE CASCADE,
  
  funding_type        funding_type NOT NULL,
  status              funding_case_status DEFAULT 'NOT_STARTED',
  
   
  requested_amount    DECIMAL(10,2),
  approved_amount     DECIMAL(10,2),
  student_balance     DECIMAL(10,2),
  
   
  external_reference  TEXT,   
  
   
  eligibility_result  JSONB,
  denial_reason       TEXT,
  
   
  expiration_date     DATE,
  submitted_at        TIMESTAMPTZ,
  approved_at         TIMESTAMPTZ,
  
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE TABLE IF NOT EXISTS public.paris_workflow_events (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id      UUID NOT NULL REFERENCES public.paris_applications(id) ON DELETE CASCADE,
  
  event_type          TEXT NOT NULL,   
  actor_type          workflow_actor_type NOT NULL,
  actor_id            UUID,
  
   
  previous_status     application_workflow_status,
  new_status          application_workflow_status,
  
   
  payload             JSONB DEFAULT '{}',
  
  created_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE TABLE IF NOT EXISTS public.paris_workflow_tasks (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id      UUID NOT NULL REFERENCES public.paris_applications(id) ON DELETE CASCADE,
  
  task_type           TEXT NOT NULL,   
  title               TEXT NOT NULL,
  description         TEXT,
  
   
  assigned_role       TEXT,   
  assigned_user_id    UUID,
  
   
  priority            workflow_task_priority DEFAULT 'NORMAL',
  status              workflow_task_status DEFAULT 'OPEN',
  
   
  due_at              TIMESTAMPTZ,
  completed_at        TIMESTAMPTZ,
  
   
  metadata            JSONB DEFAULT '{}',
  
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.python_executions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    script_id UUID REFERENCES python_scripts(id),
    name TEXT,
    input_data JSONB DEFAULT '{}',
    output_data JSONB,
    execution_time_ms INTEGER,
    status TEXT DEFAULT 'pending' CHECK (status IN (
        'pending', 'running', 'completed', 'failed', 'timeout'
    )),
    error_message TEXT,
    logs TEXT,
    worker_id TEXT,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE TABLE IF NOT EXISTS public.sop_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sop_id UUID NOT NULL REFERENCES sop_templates(id) ON DELETE CASCADE,
  assigned_to UUID NOT NULL REFERENCES auth.users(id),
  assigned_by UUID REFERENCES auth.users(id),
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'completed', 'overdue')),
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/20260707000001_critical_missing_tables.sql
CREATE TABLE IF NOT EXISTS public.staff_attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_user_id UUID REFERENCES public.staff_users(id),
    date DATE NOT NULL,
    status TEXT DEFAULT 'present',
    clock_in TIMESTAMPTZ,
    clock_out TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.verification_checkers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID REFERENCES verification_tasks(id),
    name TEXT NOT NULL,
    checker_type TEXT NOT NULL CHECK (checker_type IN (
        'required_fields', 'regex_match', 'range_check', 'mapping_complete',
        'relationship_valid', 'custom', 'syntax', 'boundary', 'convergence'
    )),
    description TEXT,
    config JSONB NOT NULL DEFAULT '{}',
    error_message TEXT,
    severity TEXT DEFAULT 'error' CHECK (severity IN ('error', 'warning', 'info')),
    version INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.verification_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID REFERENCES verification_tasks(id),
    input_data JSONB NOT NULL,
    output_data JSONB NOT NULL,
    checker_results JSONB DEFAULT '[]',
    rubric_scores JSONB,
    overall_score FLOAT,
    pass BOOLEAN NOT NULL,
    status TEXT DEFAULT 'pending' CHECK (status IN (
        'passed', 'failed', 'needs_review'
    )),
    evaluator TEXT DEFAULT 'system' CHECK (evaluator IN ('system', 'human', 'hybrid')),
    execution_time_ms INTEGER,
    reviewed_by UUID REFERENCES auth.users(id),
    review_notes TEXT,
    review_status TEXT DEFAULT 'draft' CHECK (review_status IN (
        'draft', 'pending', 'approved', 'rejected'
    )),
    reviewed_at TIMESTAMPTZ,
    created_by UUID REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE TABLE IF NOT EXISTS public.verification_rubrics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID REFERENCES verification_tasks(id),
    name TEXT NOT NULL,
    description TEXT,
    categories JSONB NOT NULL DEFAULT '{}',
    category_weights JSONB NOT NULL DEFAULT '{}',
    pass_threshold FLOAT DEFAULT 70,
    grade_thresholds JSONB,
    version INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Source indexes, guarded for replay
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_openfoam_cases_type ON public.openfoam_cases(case_type);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_openfoam_cases_status ON public.openfoam_cases(status);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_cfd_jobs_status ON public.cfd_jobs(status);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_cfd_jobs_case ON public.cfd_jobs(case_id);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_verification_tasks_domain ON public.verification_tasks(domain);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_verification_tasks_status ON public.verification_tasks(status);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_verification_results_task ON public.verification_results(task_id);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_verification_results_status ON public.verification_results(status);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_compliance_rules_type ON public.compliance_rules(rule_type);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_compliance_rules_active ON public.compliance_rules(is_active);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_knowledge_entries_type ON public.knowledge_entries(entry_type);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_knowledge_entries_domain ON public.knowledge_entries(domain);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_knowledge_entries_published ON public.knowledge_entries(is_published);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_standards_registry_org ON public.standards_registry(organization);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_regulations_jurisdiction ON public.regulations(jurisdiction);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_course_definitions_status ON public.course_definitions(approval_status);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_workforce_agents_domain ON public.workforce_agents(domain);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_workforce_agents_active ON public.workforce_agents(is_active);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_agent_assignments_status ON public.agent_task_assignments(status);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_evidence_source ON public.evidence_records(source_type);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_confidence_history_source ON public.confidence_history(source_type, source_id);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
CREATE INDEX IF NOT EXISTS idx_workflow_executions_status ON public.workflow_executions(status);
-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
create index IF NOT EXISTS ai_agent_status_agent_type_idx 
  on public.ai_agent_status (agent_type);
-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
create index IF NOT EXISTS ai_agent_status_created_at_idx 
  on public.ai_agent_status (created_at desc);
-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
create index IF NOT EXISTS ai_agent_status_agent_time_idx 
  on public.ai_agent_status (agent_type, created_at desc);
-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
create index IF NOT EXISTS ai_webhooks_enabled_idx 
  on public.ai_webhooks (enabled);
-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
create index IF NOT EXISTS ai_webhooks_event_types_idx 
  on public.ai_webhooks using gin (event_types);
-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
create index IF NOT EXISTS ai_webhook_deliveries_webhook_id_idx 
  on public.ai_webhook_deliveries (webhook_id);
-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
create index IF NOT EXISTS ai_webhook_deliveries_status_idx 
  on public.ai_webhook_deliveries (status);
-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
create index IF NOT EXISTS ai_webhook_deliveries_created_at_idx 
  on public.ai_webhook_deliveries (created_at desc);
-- Source: supabase/migrations/20260817061000_ai_evaluation_regression_domain.sql
create index IF NOT EXISTS ai_eval_failures_result_idx
  on public.ai_eval_failures (result_id, priority);
-- Source: supabase/migrations/20260817061000_ai_evaluation_regression_domain.sql
create index IF NOT EXISTS ai_traces_workflow_created_idx
  on public.ai_traces (workflow, created_at desc);
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
CREATE INDEX IF NOT EXISTS idx_ai_messages_session ON public.ai_interview_messages(session_id);
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
CREATE INDEX IF NOT EXISTS idx_ai_messages_order ON public.ai_interview_messages(session_id, message_order);
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
CREATE INDEX IF NOT EXISTS idx_ai_assessments_session ON public.ai_interview_assessments(session_id);
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
CREATE INDEX IF NOT EXISTS idx_ai_assessments_user ON public.ai_interview_assessments(user_id);
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
CREATE INDEX IF NOT EXISTS idx_ai_assessments_recommendation ON public.ai_interview_assessments(overall_recommendation);
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
CREATE INDEX IF NOT EXISTS idx_ai_assessments_created ON public.ai_interview_assessments(created_at DESC);
-- Source: supabase/migrations/20260527000003_apprentice_document_system.sql
CREATE INDEX IF NOT EXISTS idx_apprentice_docs_student
  ON public.apprentice_documents (student_id, program_slug);
-- Source: supabase/migrations/20260527000003_apprentice_document_system.sql
CREATE INDEX IF NOT EXISTS idx_apprentice_docs_status
  ON public.apprentice_documents (status);
-- Source: supabase/migrations/20260527000003_apprentice_document_system.sql
CREATE INDEX IF NOT EXISTS idx_apprentice_docs_type
  ON public.apprentice_documents (student_id, document_type);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE INDEX IF NOT EXISTS idx_sop_templates_category ON public.sop_templates(category);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE INDEX IF NOT EXISTS idx_sop_templates_status ON public.sop_templates(status);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE INDEX IF NOT EXISTS idx_sop_assignments_sop_id ON public.sop_assignments(sop_id);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE INDEX IF NOT EXISTS idx_sop_assignments_assigned_to ON public.sop_assignments(assigned_to);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE INDEX IF NOT EXISTS idx_employee_tasks_employee_id ON public.employee_tasks(employee_id);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE INDEX IF NOT EXISTS idx_testing_sessions_student_id ON public.testing_sessions(student_id);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE INDEX IF NOT EXISTS idx_testing_sessions_scheduled ON public.testing_sessions(scheduled_at);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE INDEX IF NOT EXISTS idx_apprentice_records_student_id ON public.apprentice_records(student_id);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
CREATE INDEX IF NOT EXISTS idx_partner_accounts_type ON public.partner_accounts(partner_type);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_assignments_enrollment ON public.cmi_assignments(enrollment_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_assignments_module ON public.cmi_assignments(module_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_assignments_lesson ON public.cmi_assignments(lesson_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_lesson_progress_enrollment ON public.cmi_lesson_progress(enrollment_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_lesson_progress_lesson ON public.cmi_lesson_progress(lesson_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_lesson_progress_student ON public.cmi_lesson_progress(student_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_attempts_enrollment ON public.cmi_attempts(enrollment_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_attempts_student ON public.cmi_attempts(student_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_attempts_lesson ON public.cmi_attempts(lesson_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_instructor_reports_student ON public.cmi_instructor_reports(student_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_instructor_reports_instructor ON public.cmi_instructor_reports(instructor_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_compliance_student ON public.cmi_compliance_records(student_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_compliance_enrollment ON public.cmi_compliance_records(enrollment_id);
-- Source: supabase/migrations/20260707000008_cmi_complete.sql
CREATE INDEX IF NOT EXISTS idx_cmi_compliance_met ON public.cmi_compliance_records(met);
-- Source: supabase/migrations/20260328000001_partner_org_model.sql
CREATE INDEX IF NOT EXISTS idx_cohort_enrollments_cohort  ON public.cohort_enrollments (cohort_id);
-- Source: supabase/migrations/20260328000001_partner_org_model.sql
CREATE INDEX IF NOT EXISTS idx_cohort_enrollments_learner ON public.cohort_enrollments (learner_id);
-- Source: supabase/migrations/20260201900000_add_missing_tables.sql
CREATE INDEX IF NOT EXISTS idx_copilot_deployments_type_status ON public.copilot_deployments(copilot_type, status);
-- Source: supabase/migrations/20260820054000_trust_procurement_demo_foundation.sql
create index IF NOT EXISTS idx_public_claim_registry_public
  on public.public_claim_registry(public_claim_allowed, status, claim_category);
-- Source: supabase/migrations/20260820054000_trust_procurement_demo_foundation.sql
create index IF NOT EXISTS idx_public_claim_registry_scope
  on public.public_claim_registry(scope_type, scope_id);
-- Source: supabase/migrations/20260820054000_trust_procurement_demo_foundation.sql
create index IF NOT EXISTS idx_public_claim_registry_validity
  on public.public_claim_registry(valid_through) where public_claim_allowed = true;
-- Source: supabase/migrations/20260820054000_trust_procurement_demo_foundation.sql
create index IF NOT EXISTS idx_demo_events_persona on public.demo_events(persona_id, occurred_at desc);
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create index IF NOT EXISTS platform_health_snapshots_capability_created_idx
on public.platform_health_snapshots (capability, created_at desc);
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create index IF NOT EXISTS platform_health_snapshots_recent_idx
on public.platform_health_snapshots (created_at desc)
where status != 'healthy';
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create index IF NOT EXISTS platform_evaluation_definitions_org_type_idx
on public.platform_evaluation_definitions (organization_id, evaluation_type);
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create index IF NOT EXISTS media_asset_references_asset_idx
on public.media_asset_references (media_asset_id);
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create index IF NOT EXISTS media_asset_references_target_idx
on public.media_asset_references (referenced_by_type, referenced_by_id);
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create index IF NOT EXISTS deployment_records_org_service_idx
on public.deployment_records (organization_id, service, created_at desc);
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create index IF NOT EXISTS deployment_records_sha_idx
on public.deployment_records (commit_sha);
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
create index IF NOT EXISTS deployment_events_deployment_idx
on public.deployment_events (deployment_id, created_at);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE INDEX IF NOT EXISTS idx_fssa_participants_program    ON public.fssa_participants(program_id);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE INDEX IF NOT EXISTS idx_fssa_participants_status     ON public.fssa_participants(enrollment_status);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE INDEX IF NOT EXISTS idx_fssa_participants_county     ON public.fssa_participants(county);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE INDEX IF NOT EXISTS idx_fssa_participants_created_at ON public.fssa_participants(created_at DESC);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE INDEX IF NOT EXISTS idx_fssa_attendance_participant ON public.fssa_attendance(participant_id);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE INDEX IF NOT EXISTS idx_fssa_attendance_date       ON public.fssa_attendance(session_date DESC);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE INDEX IF NOT EXISTS idx_fssa_budget_fiscal_year ON public.fssa_budget(fiscal_year);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE INDEX IF NOT EXISTS idx_fssa_budget_category    ON public.fssa_budget(category);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE INDEX IF NOT EXISTS idx_fssa_components_participant ON public.fssa_program_components(participant_id);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE INDEX IF NOT EXISTS idx_fssa_components_type        ON public.fssa_program_components(component_type);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
CREATE INDEX IF NOT EXISTS idx_fssa_components_status      ON public.fssa_program_components(status);
-- Source: supabase/migrations/20260711000001_curriculum_licensing_tables.sql
CREATE INDEX IF NOT EXISTS idx_lc_license ON public.license_changes(license_id);
-- Source: supabase/migrations/20260821180500_media_director_provenance.sql
create index IF NOT EXISTS media_likeness_consents_character_idx on public.media_likeness_consents(character_id, consent_status);
-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
CREATE INDEX IF NOT EXISTS idx_testing_leads_email ON public.testing_leads(email);
-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
CREATE INDEX IF NOT EXISTS idx_testing_leads_status ON public.testing_leads(status);
-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
CREATE INDEX IF NOT EXISTS idx_nail_partner_apps_status ON public.nail_partner_applications(status);
-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
CREATE INDEX IF NOT EXISTS idx_scheduled_messages_user ON public.scheduled_messages(user_id);
-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
CREATE INDEX IF NOT EXISTS idx_scheduled_messages_scheduled_at ON public.scheduled_messages(scheduled_at);
-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
CREATE INDEX IF NOT EXISTS idx_workforce_analytics_date ON public.workforce_analytics(report_date);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_applications_applicant ON public.paris_applications (applicant_id);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_applications_program ON public.paris_applications (program_id);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_applications_status ON public.paris_applications (workflow_status);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_applications_recruiter ON public.paris_applications (assigned_recruiter_id);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_applications_created ON public.paris_applications (created_at DESC);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_applications_number ON public.paris_applications (application_number);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_docs_application ON public.paris_application_documents (application_id);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_docs_status ON public.paris_application_documents (status);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_docs_application_status ON public.paris_application_documents (application_id, status);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_funding_application ON public.paris_funding_cases (application_id);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_funding_status ON public.paris_funding_cases (status);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_funding_type ON public.paris_funding_cases (funding_type);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_tasks_application ON public.paris_workflow_tasks (application_id);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_tasks_status ON public.paris_workflow_tasks (status);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_tasks_user ON public.paris_workflow_tasks (assigned_user_id, status);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_tasks_role ON public.paris_workflow_tasks (assigned_role, status);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_tasks_due ON public.paris_workflow_tasks (due_at) WHERE status IN ('OPEN', 'IN_PROGRESS');
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_events_application ON public.paris_workflow_events (application_id);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_events_type ON public.paris_workflow_events (event_type);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_events_created ON public.paris_workflow_events (application_id, created_at DESC);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_notes_application ON public.paris_application_notes (application_id);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
CREATE INDEX IF NOT EXISTS idx_paris_decisions_application ON public.paris_application_decisions (application_id);
-- Source: supabase/migrations/20260817000002_paris_interview_tables.sql
CREATE INDEX IF NOT EXISTS idx_interview_sessions_application_ref ON public.paris_interview_sessions(application_ref);
-- Source: supabase/migrations/20260817000002_paris_interview_tables.sql
CREATE INDEX IF NOT EXISTS idx_interview_sessions_status ON public.paris_interview_sessions(status);
-- Source: supabase/migrations/20260817000002_paris_interview_tables.sql
CREATE INDEX IF NOT EXISTS idx_interview_sessions_program ON public.paris_interview_sessions(program_slug);
-- Source: supabase/migrations/20260817000002_paris_interview_tables.sql
CREATE INDEX IF NOT EXISTS idx_interview_sessions_created ON public.paris_interview_sessions(created_at);
-- Source: supabase/migrations/20260503000006_program_operational_tables.sql
CREATE INDEX IF NOT EXISTS idx_pcm_program_id
  ON public.program_curriculum_modules(program_id, module_order);
-- Source: supabase/migrations/20260503000006_program_operational_tables.sql
CREATE INDEX IF NOT EXISTS idx_pet_program_id
  ON public.program_enrollment_tracks(program_id, track_order);
-- Source: supabase/migrations/20260826184500_create_runtime_errors.sql
CREATE INDEX IF NOT EXISTS runtime_errors_unresolved_timestamp_idx
  ON public.runtime_errors ("timestamp" DESC)
  WHERE resolved = false;
-- Source: supabase/migrations/20260201000004_student_enrollments_canonical.sql
CREATE INDEX IF NOT EXISTS idx_student_enrollments_student_id ON public.student_enrollments(student_id);
-- Source: supabase/migrations/20260201000004_student_enrollments_canonical.sql
CREATE INDEX IF NOT EXISTS idx_student_enrollments_program_slug ON public.student_enrollments(program_slug);
-- Source: supabase/migrations/20260201000004_student_enrollments_canonical.sql
CREATE INDEX IF NOT EXISTS idx_student_enrollments_status ON public.student_enrollments(status);
-- Source: supabase/migrations/20260201000004_student_enrollments_canonical.sql
CREATE INDEX IF NOT EXISTS idx_student_enrollments_stripe_session ON public.student_enrollments(stripe_checkout_session_id);
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
CREATE INDEX IF NOT EXISTS idx_studio_workspaces_user ON public.studio_workspaces(user_id);
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
CREATE INDEX IF NOT EXISTS idx_studio_files_workspace ON public.studio_files(workspace_id);
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
CREATE INDEX IF NOT EXISTS idx_studio_files_path ON public.studio_files(workspace_id, path);
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
CREATE INDEX IF NOT EXISTS idx_studio_terminal_sessions_workspace ON public.studio_terminal_sessions(workspace_id);
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
CREATE INDEX IF NOT EXISTS idx_studio_terminal_commands_session ON public.studio_terminal_commands(session_id);
-- Source: supabase/migrations/20260203900000_agreement_enforcement.sql
CREATE INDEX IF NOT EXISTS idx_user_docs_user ON public.user_documents(user_id);
-- Source: supabase/migrations/20260203900000_agreement_enforcement.sql
CREATE INDEX IF NOT EXISTS idx_user_docs_status ON public.user_documents(status);
-- Source: supabase/migrations/20260217000001_lms_operational_readiness.sql
CREATE INDEX IF NOT EXISTS idx_video_progress_user ON public.video_progress(user_id);
-- Source: supabase/migrations/20260217000001_lms_operational_readiness.sql
CREATE INDEX IF NOT EXISTS idx_video_progress_lesson ON public.video_progress(user_id, lesson_id);

-- Row-level security from source migrations
ALTER TABLE public.admin_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_task_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_agent_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_eval_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_interview_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_interview_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_model_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_traces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_webhooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.apprentice_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.apprentice_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assessment_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cfd_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cohort_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competency_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compliance_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.confidence_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.copilot_deployments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curriculum_structures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.demo_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.demo_personas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deployment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deployment_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employer_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enrollment_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fssa_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fssa_budget ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fssa_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fssa_program_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.handbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_asset_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_characters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_likeness_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nail_partner_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.openfoam_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paris_application_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paris_application_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paris_application_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paris_application_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paris_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paris_funding_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paris_interview_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paris_workflow_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paris_workflow_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_evaluation_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_health_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.preparer_payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prompt_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_claim_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.python_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.python_scripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.regression_suites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.regulations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.runtime_errors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sandbox_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sop_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sop_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.standards_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_terminal_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_terminal_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tax_fee_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.testing_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.testing_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_checkers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_rubrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.video_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workforce_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workforce_analytics ENABLE ROW LEVEL SECURITY;

-- Policies: drop/recreate to keep this migration repeatable
-- Source: supabase/migrations/20260213000001_missing_component_tables.sql
DROP POLICY IF EXISTS "Own notifications" ON public.admin_notifications;
CREATE POLICY "Own notifications" ON public.admin_notifications FOR SELECT USING (auth.uid() = admin_id);
-- Source: supabase/migrations/20260213000001_missing_component_tables.sql
DROP POLICY IF EXISTS "Own update" ON public.admin_notifications;
CREATE POLICY "Own update" ON public.admin_notifications FOR UPDATE USING (auth.uid() = admin_id);
-- Source: supabase/migrations/20260213000001_missing_component_tables.sql
DROP POLICY IF EXISTS "Service role insert" ON public.admin_notifications;
CREATE POLICY "Service role insert" ON public.admin_notifications FOR INSERT WITH CHECK (auth.role() = 'service_role');
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Users can manage own assignments" ON public.agent_task_assignments;
CREATE POLICY "Users can manage own assignments" ON public.agent_task_assignments
    FOR ALL USING (auth.uid() = created_by OR auth.uid() = assigned_to);
-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
DROP POLICY IF EXISTS "ai_agent_status service role full access" ON public.ai_agent_status;
create policy "ai_agent_status service role full access"
  on public.ai_agent_status for all to service_role using (true) with check (true);
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
DROP POLICY IF EXISTS "Admins can update assessments" ON public.ai_interview_assessments;
CREATE POLICY "Admins can update assessments" ON public.ai_interview_assessments
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true)
  );
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
DROP POLICY IF EXISTS "Admins can view all assessments" ON public.ai_interview_assessments;
CREATE POLICY "Admins can view all assessments" ON public.ai_interview_assessments
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true)
  );
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
DROP POLICY IF EXISTS "Service role full access assessments" ON public.ai_interview_assessments;
CREATE POLICY "Service role full access assessments" ON public.ai_interview_assessments
  FOR ALL TO service_role USING (true);
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
DROP POLICY IF EXISTS "Users can view own assessments" ON public.ai_interview_assessments;
CREATE POLICY "Users can view own assessments" ON public.ai_interview_assessments
  FOR SELECT USING (auth.uid() = user_id);
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
DROP POLICY IF EXISTS "Admins can view all messages" ON public.ai_interview_messages;
CREATE POLICY "Admins can view all messages" ON public.ai_interview_messages
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      JOIN public.ai_interview_sessions s ON s.user_id = p.id
      WHERE p.is_admin = true AND s.id = session_id
    )
  );
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
DROP POLICY IF EXISTS "Service role full access messages" ON public.ai_interview_messages;
CREATE POLICY "Service role full access messages" ON public.ai_interview_messages
  FOR ALL TO service_role USING (true);
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
DROP POLICY IF EXISTS "Users can create own messages" ON public.ai_interview_messages;
CREATE POLICY "Users can create own messages" ON public.ai_interview_messages
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.ai_interview_sessions s
      WHERE s.id = session_id AND s.user_id = auth.uid()
    )
  );
-- Source: supabase/migrations/20260705000001_paris_career_guidance.sql
DROP POLICY IF EXISTS "Users can view own messages" ON public.ai_interview_messages;
CREATE POLICY "Users can view own messages" ON public.ai_interview_messages
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.ai_interview_sessions s
      WHERE s.id = session_id AND s.user_id = auth.uid()
    )
  );
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Public read active models" ON public.ai_model_configs;
CREATE POLICY "Public read active models" ON public.ai_model_configs
    FOR SELECT USING (is_active = true);
-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
DROP POLICY IF EXISTS "ai_webhook_deliveries service role full access" ON public.ai_webhook_deliveries;
create policy "ai_webhook_deliveries service role full access"
  on public.ai_webhook_deliveries for all to service_role using (true) with check (true);
-- Source: supabase/migrations/20260817000001_ai_gateway_tables.sql
DROP POLICY IF EXISTS "ai_webhooks service role full access" ON public.ai_webhooks;
create policy "ai_webhooks service role full access"
  on public.ai_webhooks for all to service_role using (true) with check (true);
-- Source: supabase/migrations/20260527000003_apprentice_document_system.sql
DROP POLICY IF EXISTS "apprentice_docs_admin_all" ON public.apprentice_documents;
CREATE POLICY "apprentice_docs_admin_all" ON public.apprentice_documents FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid()
        AND role IN ('admin', 'super_admin', 'staff')
    )
  );
-- Source: supabase/migrations/20260527000003_apprentice_document_system.sql
DROP POLICY IF EXISTS "apprentice_docs_student_delete" ON public.apprentice_documents;
CREATE POLICY "apprentice_docs_student_delete" ON public.apprentice_documents FOR DELETE
  USING (auth.uid() = student_id AND status IN ('pending', 'rejected'));
-- Source: supabase/migrations/20260527000003_apprentice_document_system.sql
DROP POLICY IF EXISTS "apprentice_docs_student_insert" ON public.apprentice_documents;
CREATE POLICY "apprentice_docs_student_insert" ON public.apprentice_documents FOR INSERT
  WITH CHECK (auth.uid() = student_id);
-- Source: supabase/migrations/20260527000003_apprentice_document_system.sql
DROP POLICY IF EXISTS "apprentice_docs_student_select" ON public.apprentice_documents;
CREATE POLICY "apprentice_docs_student_select" ON public.apprentice_documents FOR SELECT
  USING (auth.uid() = student_id);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
DROP POLICY IF EXISTS "Admin full access apprentice_records" ON public.apprentice_records;
CREATE POLICY "Admin full access apprentice_records" ON public.apprentice_records FOR ALL USING (auth.role() = 'service_role');
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Users can manage own jobs" ON public.cfd_jobs;
CREATE POLICY "Users can manage own jobs" ON public.cfd_jobs
    FOR ALL USING (auth.uid() = created_by);
-- Source: supabase/migrations/20260328000002_partner_rls.sql
DROP POLICY IF EXISTS "admin_all" ON public.cohort_enrollments;
CREATE POLICY "admin_all"         ON public.cohort_enrollments USING (is_platform_admin());
-- Source: supabase/migrations/20260328000002_partner_rls.sql
DROP POLICY IF EXISTS "org_admin_insert" ON public.cohort_enrollments;
CREATE POLICY "org_admin_insert"  ON public.cohort_enrollments FOR INSERT WITH CHECK (is_platform_admin() OR EXISTS (SELECT 1 FROM public.cohorts c WHERE c.id = cohort_id AND c.organization_id = ANY(get_my_organization_ids())));
-- Source: supabase/migrations/20260328000002_partner_rls.sql
DROP POLICY IF EXISTS "org_member_select" ON public.cohort_enrollments;
CREATE POLICY "org_member_select" ON public.cohort_enrollments FOR SELECT USING (learner_id = auth.uid() OR is_platform_admin() OR EXISTS (SELECT 1 FROM public.cohorts c WHERE c.id = cohort_id AND c.organization_id = ANY(get_my_organization_ids())));
-- Source: supabase/migrations/20260328000002_partner_rls.sql
DROP POLICY IF EXISTS "service_role_all" ON public.cohort_enrollments;
CREATE POLICY "service_role_all"  ON public.cohort_enrollments USING (auth.role() = 'service_role');
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Public read active compliance rules" ON public.compliance_rules;
CREATE POLICY "Public read active compliance rules" ON public.compliance_rules
    FOR SELECT USING (is_active = true);
-- Source: supabase/migrations/20260201900000_add_missing_tables.sql
DROP POLICY IF EXISTS "Admins can manage copilot deployments" ON public.copilot_deployments;
CREATE POLICY "Admins can manage copilot deployments" ON public.copilot_deployments
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM profiles 
      WHERE profiles.id = auth.uid() 
      AND profiles.role IN ('admin', 'super_admin')
    )
  );
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Users can manage own courses" ON public.course_definitions;
CREATE POLICY "Users can manage own courses" ON public.course_definitions
    FOR ALL USING (auth.uid() = created_by);
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
DROP POLICY IF EXISTS "deployment events service role full access" ON public.deployment_events;
create policy "deployment events service role full access"
on public.deployment_events for all to service_role using (true) with check (true);
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
DROP POLICY IF EXISTS "deployment records service role full access" ON public.deployment_records;
create policy "deployment records service role full access"
on public.deployment_records for all to service_role using (true) with check (true);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
DROP POLICY IF EXISTS "Admin full access employee_tasks" ON public.employee_tasks;
CREATE POLICY "Admin full access employee_tasks" ON public.employee_tasks FOR ALL USING (auth.role() = 'service_role');
-- Source: supabase/migrations/20260707000001_critical_missing_tables.sql
DROP POLICY IF EXISTS "Allow authenticated" ON public.employer_documents;
CREATE POLICY "Allow authenticated" ON public.employer_documents FOR ALL TO authenticated USING (true);
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
DROP POLICY IF EXISTS fssa_attendance_admin_read ON public.fssa_attendance;
CREATE policy fssa_attendance_admin_read on public.fssa_attendance
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('admin','super_admin','staff')
    )
  );
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
DROP POLICY IF EXISTS fssa_attendance_admin_write ON public.fssa_attendance;
CREATE policy fssa_attendance_admin_write on public.fssa_attendance
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('admin','super_admin','staff')
    )
  );
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
DROP POLICY IF EXISTS fssa_budget_admin_read ON public.fssa_budget;
CREATE policy fssa_budget_admin_read on public.fssa_budget
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('admin','super_admin','staff')
    )
  );
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
DROP POLICY IF EXISTS fssa_budget_admin_write ON public.fssa_budget;
CREATE policy fssa_budget_admin_write on public.fssa_budget
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('admin','super_admin','staff')
    )
  );
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
DROP POLICY IF EXISTS fssa_participants_admin_read ON public.fssa_participants;
CREATE policy fssa_participants_admin_read on public.fssa_participants
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('admin','super_admin','staff')
    )
  );
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
DROP POLICY IF EXISTS fssa_participants_admin_write ON public.fssa_participants;
CREATE policy fssa_participants_admin_write on public.fssa_participants
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('admin','super_admin','staff')
    )
  );
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
DROP POLICY IF EXISTS fssa_components_admin_read ON public.fssa_program_components;
CREATE policy fssa_components_admin_read on public.fssa_program_components
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('admin','super_admin','staff')
    )
  );
-- Source: supabase/migrations/20260427000006_fssa_snap_et_system.sql
DROP POLICY IF EXISTS fssa_components_admin_write ON public.fssa_program_components;
CREATE policy fssa_components_admin_write on public.fssa_program_components
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('admin','super_admin','staff')
    )
  );
-- Source: supabase/migrations/20260707000001_critical_missing_tables.sql
DROP POLICY IF EXISTS "Allow authenticated" ON public.handbooks;
CREATE POLICY "Allow authenticated" ON public.handbooks FOR SELECT TO authenticated USING (true);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Public read published knowledge" ON public.knowledge_entries;
CREATE POLICY "Public read published knowledge" ON public.knowledge_entries
    FOR SELECT USING (is_published = true);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Users can manage own knowledge" ON public.knowledge_entries;
CREATE POLICY "Users can manage own knowledge" ON public.knowledge_entries
    FOR ALL USING (auth.uid() = created_by);
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
DROP POLICY IF EXISTS "media asset references service role full access" ON public.media_asset_references;
create policy "media asset references service role full access"
on public.media_asset_references for all to service_role using (true) with check (true);
-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
DROP POLICY IF EXISTS "Allow authenticated" ON public.nail_partner_applications;
CREATE POLICY "Allow authenticated" ON public.nail_partner_applications FOR ALL TO authenticated USING (true);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Users can manage own cases" ON public.openfoam_cases;
CREATE POLICY "Users can manage own cases" ON public.openfoam_cases
    FOR ALL USING (auth.uid() = created_by);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_decisions_applicant_select" ON public.paris_application_decisions;
CREATE POLICY "paris_decisions_applicant_select" ON public.paris_application_decisions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.paris_applications
      WHERE id = application_id AND applicant_id = auth.uid()
    )
  );
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_decisions_staff_all" ON public.paris_application_decisions;
CREATE POLICY "paris_decisions_staff_all" ON public.paris_application_decisions
  FOR ALL USING (is_admin_or_staff(auth.uid()));
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_docs_applicant_insert" ON public.paris_application_documents;
CREATE POLICY "paris_docs_applicant_insert" ON public.paris_application_documents
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.paris_applications
      WHERE id = application_id AND applicant_id = auth.uid()
    )
  );
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_docs_applicant_select" ON public.paris_application_documents;
CREATE POLICY "paris_docs_applicant_select" ON public.paris_application_documents
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.paris_applications
      WHERE id = application_id AND applicant_id = auth.uid()
    )
  );
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_docs_staff_all" ON public.paris_application_documents;
CREATE POLICY "paris_docs_staff_all" ON public.paris_application_documents
  FOR ALL USING (is_admin_or_staff(auth.uid()));
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_docs_staff_select" ON public.paris_application_documents;
CREATE POLICY "paris_docs_staff_select" ON public.paris_application_documents
  FOR SELECT USING (is_admin_or_staff(auth.uid()));
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_enrollments_applicant_select" ON public.paris_application_enrollments;
CREATE POLICY "paris_enrollments_applicant_select" ON public.paris_application_enrollments
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.paris_applications
      WHERE id = application_id AND applicant_id = auth.uid()
    )
  );
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_enrollments_staff_all" ON public.paris_application_enrollments;
CREATE POLICY "paris_enrollments_staff_all" ON public.paris_application_enrollments
  FOR ALL USING (is_admin_or_staff(auth.uid()));
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_notes_applicant_select_internal" ON public.paris_application_notes;
CREATE POLICY "paris_notes_applicant_select_internal" ON public.paris_application_notes
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.paris_applications pa WHERE pa.id = application_id AND pa.applicant_id = auth.uid()) OR NOT is_internal
  );
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_notes_staff_all" ON public.paris_application_notes;
CREATE POLICY "paris_notes_staff_all" ON public.paris_application_notes
  FOR ALL USING (is_admin_or_staff(auth.uid()));
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_applications_applicant_insert" ON public.paris_applications;
CREATE POLICY "paris_applications_applicant_insert" ON public.paris_applications
  FOR INSERT WITH CHECK (applicant_id = auth.uid());
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_applications_applicant_select" ON public.paris_applications;
CREATE POLICY "paris_applications_applicant_select" ON public.paris_applications
  FOR SELECT USING (applicant_id = auth.uid());
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_applications_applicant_update" ON public.paris_applications;
CREATE POLICY "paris_applications_applicant_update" ON public.paris_applications
  FOR UPDATE USING (applicant_id = auth.uid() AND workflow_status = 'DRAFT');
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_applications_staff_select" ON public.paris_applications;
CREATE POLICY "paris_applications_staff_select" ON public.paris_applications
  FOR SELECT USING (is_admin_or_staff(auth.uid()));
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_applications_staff_update" ON public.paris_applications;
CREATE POLICY "paris_applications_staff_update" ON public.paris_applications
  FOR UPDATE USING (is_admin_or_staff(auth.uid()));
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_funding_applicant_select" ON public.paris_funding_cases;
CREATE POLICY "paris_funding_applicant_select" ON public.paris_funding_cases
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.paris_applications
      WHERE id = application_id AND applicant_id = auth.uid()
    )
  );
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_funding_staff_all" ON public.paris_funding_cases;
CREATE POLICY "paris_funding_staff_all" ON public.paris_funding_cases
  FOR ALL USING (is_admin_or_staff(auth.uid()));
-- Source: supabase/migrations/20260817000002_paris_interview_tables.sql
DROP POLICY IF EXISTS "Authenticated users can view their own interview sessions" ON public.paris_interview_sessions;
CREATE POLICY "Authenticated users can view their own interview sessions"
  ON public.paris_interview_sessions
  FOR SELECT
  TO authenticated
  USING (application_ref IN (
    SELECT application_ref 
    FROM paris_applications 
    WHERE email = (SELECT email FROM auth.users WHERE id = auth.uid())
  ));
-- Source: supabase/migrations/20260817000002_paris_interview_tables.sql
DROP POLICY IF EXISTS "Service role can manage all interview sessions" ON public.paris_interview_sessions;
CREATE POLICY "Service role can manage all interview sessions"
  ON public.paris_interview_sessions
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_events_applicant_select" ON public.paris_workflow_events;
CREATE POLICY "paris_events_applicant_select" ON public.paris_workflow_events
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.paris_applications
      WHERE id = application_id AND applicant_id = auth.uid()
    )
  );
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_events_staff_insert" ON public.paris_workflow_events;
CREATE POLICY "paris_events_staff_insert" ON public.paris_workflow_events
  FOR INSERT WITH CHECK (is_admin_or_staff(auth.uid()));
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_events_staff_select" ON public.paris_workflow_events;
CREATE POLICY "paris_events_staff_select" ON public.paris_workflow_events
  FOR SELECT USING (is_admin_or_staff(auth.uid()));
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_tasks_applicant_select" ON public.paris_workflow_tasks;
CREATE POLICY "paris_tasks_applicant_select" ON public.paris_workflow_tasks
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.paris_applications
      WHERE id = application_id AND applicant_id = auth.uid()
    )
  );
-- Source: supabase/migrations/20260723000001_paris_zora_workflow.sql
DROP POLICY IF EXISTS "paris_tasks_staff_all" ON public.paris_workflow_tasks;
CREATE POLICY "paris_tasks_staff_all" ON public.paris_workflow_tasks
  FOR ALL USING (is_admin_or_staff(auth.uid()));
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
DROP POLICY IF EXISTS "Admin full access partner_accounts" ON public.partner_accounts;
CREATE POLICY "Admin full access partner_accounts" ON public.partner_accounts FOR ALL USING (auth.role() = 'service_role');
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
DROP POLICY IF EXISTS "evaluation definitions service role full access" ON public.platform_evaluation_definitions;
create policy "evaluation definitions service role full access"
on public.platform_evaluation_definitions for all to service_role using (true) with check (true);
-- Source: supabase/migrations/20260729000001_platform_jobs_and_health.sql
DROP POLICY IF EXISTS "platform health snapshots service role full access" ON public.platform_health_snapshots;
create policy "platform health snapshots service role full access"
on public.platform_health_snapshots for all to service_role using (true) with check (true);
-- Source: supabase/migrations/20260218000000_rls_missing_14_tables.sql
DROP POLICY IF EXISTS "preparer_payouts_admin_all" ON public.preparer_payouts;
CREATE POLICY "preparer_payouts_admin_all" ON public.preparer_payouts
  FOR ALL TO authenticated USING (public.is_admin())
  WITH CHECK (public.is_admin());
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Users can manage own executions" ON public.python_executions;
CREATE POLICY "Users can manage own executions" ON public.python_executions
    FOR ALL USING (auth.uid() = created_by);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Users can manage own scripts" ON public.python_scripts;
CREATE POLICY "Users can manage own scripts" ON public.python_scripts
    FOR ALL USING (auth.uid() = created_by);
-- Source: supabase/migrations/20260826184500_create_runtime_errors.sql
DROP POLICY IF EXISTS runtime_errors_admin_select ON public.runtime_errors;
CREATE POLICY runtime_errors_admin_select
  ON public.runtime_errors
  FOR SELECT
  TO authenticated
  USING ((SELECT rpc_private.is_admin()));
-- Source: supabase/migrations/20260826184500_create_runtime_errors.sql
DROP POLICY IF EXISTS runtime_errors_admin_update ON public.runtime_errors;
CREATE POLICY runtime_errors_admin_update
  ON public.runtime_errors
  FOR UPDATE
  TO authenticated
  USING ((SELECT rpc_private.is_admin()))
  WITH CHECK ((SELECT rpc_private.is_admin()));
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Users can manage own workspaces" ON public.sandbox_workspaces;
CREATE POLICY "Users can manage own workspaces" ON public.sandbox_workspaces
    FOR ALL USING (auth.uid() = "current_user");
-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
DROP POLICY IF EXISTS "Allow authenticated" ON public.scheduled_messages;
CREATE POLICY "Allow authenticated" ON public.scheduled_messages FOR ALL TO authenticated USING (true);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
DROP POLICY IF EXISTS "Admin full access sop_assignments" ON public.sop_assignments;
CREATE POLICY "Admin full access sop_assignments" ON public.sop_assignments FOR ALL USING (auth.role() = 'service_role');
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
DROP POLICY IF EXISTS "Admin full access sop_templates" ON public.sop_templates;
CREATE POLICY "Admin full access sop_templates" ON public.sop_templates FOR ALL USING (auth.role() = 'service_role');
-- Source: supabase/migrations/20260707000001_critical_missing_tables.sql
DROP POLICY IF EXISTS "Allow authenticated" ON public.staff_attendance;
CREATE POLICY "Allow authenticated" ON public.staff_attendance FOR ALL TO authenticated USING (true);
-- Source: supabase/migrations/20260707000001_critical_missing_tables.sql
DROP POLICY IF EXISTS "Allow authenticated" ON public.staff_users;
CREATE POLICY "Allow authenticated" ON public.staff_users FOR ALL TO authenticated USING (true);
-- Source: supabase/migrations/20260707000001_critical_missing_tables.sql
DROP POLICY IF EXISTS "Allow authenticated" ON public.staffs;
CREATE POLICY "Allow authenticated" ON public.staffs FOR ALL TO authenticated USING (true);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Public read active standards" ON public.standards_registry;
CREATE POLICY "Public read active standards" ON public.standards_registry
    FOR SELECT USING (is_active = true);
-- Source: supabase/migrations/20260202000003_fix_security_issues.sql
DROP POLICY IF EXISTS "student_applications_insert" ON public.student_applications;
CREATE POLICY "student_applications_insert" ON public.student_applications FOR INSERT
      WITH CHECK (email IS NOT NULL AND email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' AND full_name IS NOT NULL AND LENGTH(full_name) <= 255);
-- Source: supabase/migrations/20260616000002_phlebotomy_stripe_connect.sql
DROP POLICY IF EXISTS "Admin full access to student_enrollments" ON public.student_enrollments;
CREATE POLICY "Admin full access to student_enrollments" ON public.student_enrollments
  FOR ALL USING (true);
-- Source: supabase/migrations/20260616000001_stripe_connect_vendors.sql
DROP POLICY IF EXISTS "Allow admin access to student_enrollments" ON public.student_enrollments;
CREATE POLICY "Allow admin access to student_enrollments" ON public.student_enrollments
  FOR ALL USING (auth.role() IN ('authenticated'))
  WITH CHECK (auth.role() IN ('authenticated'));
-- Source: supabase/migrations/20260201000004_student_enrollments_canonical.sql
DROP POLICY IF EXISTS "Service role full access" ON public.student_enrollments;
CREATE POLICY "Service role full access" ON public.student_enrollments
  FOR ALL USING (auth.jwt() ->> 'role' = 'service_role');
-- Source: supabase/migrations/20260201000004_student_enrollments_canonical.sql
DROP POLICY IF EXISTS "Staff can view all enrollments" ON public.student_enrollments;
CREATE POLICY "Staff can view all enrollments" ON public.student_enrollments
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles 
      WHERE id = auth.uid() 
      AND role IN ('admin', 'staff', 'instructor')
    )
  );
-- Source: supabase/migrations/20260201000004_student_enrollments_canonical.sql
DROP POLICY IF EXISTS "Students can view own enrollments" ON public.student_enrollments;
CREATE POLICY "Students can view own enrollments" ON public.student_enrollments
  FOR SELECT USING (auth.uid() = student_id);
-- Source: supabase/migrations/20260820031002_harden_admin_studio_rls_aal2_20260820.sql
DROP POLICY IF EXISTS studio_chat_history_admin_aal2_delete ON public.studio_chat_history;
CREATE POLICY studio_chat_history_admin_aal2_delete
  ON public.studio_chat_history FOR DELETE TO authenticated
  USING (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()));
-- Source: supabase/migrations/20260820031002_harden_admin_studio_rls_aal2_20260820.sql
DROP POLICY IF EXISTS studio_chat_history_admin_aal2_insert ON public.studio_chat_history;
CREATE POLICY studio_chat_history_admin_aal2_insert
  ON public.studio_chat_history FOR INSERT TO authenticated
  WITH CHECK (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()));
-- Source: supabase/migrations/20260820031002_harden_admin_studio_rls_aal2_20260820.sql
DROP POLICY IF EXISTS studio_chat_history_admin_aal2_select ON public.studio_chat_history;
CREATE POLICY studio_chat_history_admin_aal2_select
  ON public.studio_chat_history FOR SELECT TO authenticated
  USING (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()));
-- Source: supabase/migrations/20260820031002_harden_admin_studio_rls_aal2_20260820.sql
DROP POLICY IF EXISTS studio_chat_history_admin_aal2_update ON public.studio_chat_history;
CREATE POLICY studio_chat_history_admin_aal2_update
  ON public.studio_chat_history FOR UPDATE TO authenticated
  USING (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()))
  WITH CHECK (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()));
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_files_delete ON public.studio_files;
CREATE POLICY studio_files_delete ON public.studio_files
  FOR DELETE USING (
    EXISTS (SELECT 1 FROM studio_workspaces WHERE id = workspace_id AND user_id = auth.uid())
  );
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_files_insert ON public.studio_files;
CREATE POLICY studio_files_insert ON public.studio_files
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM studio_workspaces WHERE id = workspace_id AND user_id = auth.uid())
  );
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_files_select ON public.studio_files;
CREATE POLICY studio_files_select ON public.studio_files
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM studio_workspaces WHERE id = workspace_id AND user_id = auth.uid())
  );
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_files_update ON public.studio_files;
CREATE POLICY studio_files_update ON public.studio_files
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM studio_workspaces WHERE id = workspace_id AND user_id = auth.uid())
  );
-- Source: supabase/migrations/20260820031002_harden_admin_studio_rls_aal2_20260820.sql
DROP POLICY IF EXISTS studio_sessions_admin_aal2_delete ON public.studio_sessions;
CREATE POLICY studio_sessions_admin_aal2_delete
  ON public.studio_sessions FOR DELETE TO authenticated
  USING (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()));
-- Source: supabase/migrations/20260820031002_harden_admin_studio_rls_aal2_20260820.sql
DROP POLICY IF EXISTS studio_sessions_admin_aal2_insert ON public.studio_sessions;
CREATE POLICY studio_sessions_admin_aal2_insert
  ON public.studio_sessions FOR INSERT TO authenticated
  WITH CHECK (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()));
-- Source: supabase/migrations/20260820031002_harden_admin_studio_rls_aal2_20260820.sql
DROP POLICY IF EXISTS studio_sessions_admin_aal2_select ON public.studio_sessions;
CREATE POLICY studio_sessions_admin_aal2_select
  ON public.studio_sessions FOR SELECT TO authenticated
  USING (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()));
-- Source: supabase/migrations/20260820031002_harden_admin_studio_rls_aal2_20260820.sql
DROP POLICY IF EXISTS studio_sessions_admin_aal2_update ON public.studio_sessions;
CREATE POLICY studio_sessions_admin_aal2_update
  ON public.studio_sessions FOR UPDATE TO authenticated
  USING (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()))
  WITH CHECK (rpc_private.is_admin() AND (SELECT security_private.privileged_session_mfa_satisfied()));
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_terminal_commands_insert ON public.studio_terminal_commands;
CREATE POLICY studio_terminal_commands_insert ON public.studio_terminal_commands
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM studio_terminal_sessions WHERE id = session_id AND user_id = auth.uid())
  );
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_terminal_commands_select ON public.studio_terminal_commands;
CREATE POLICY studio_terminal_commands_select ON public.studio_terminal_commands
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM studio_terminal_sessions WHERE id = session_id AND user_id = auth.uid())
  );
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_terminal_sessions_insert ON public.studio_terminal_sessions;
CREATE POLICY studio_terminal_sessions_insert ON public.studio_terminal_sessions
  FOR INSERT WITH CHECK (auth.uid() = user_id);
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_terminal_sessions_select ON public.studio_terminal_sessions;
CREATE POLICY studio_terminal_sessions_select ON public.studio_terminal_sessions
  FOR SELECT USING (auth.uid() = user_id);
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_terminal_sessions_update ON public.studio_terminal_sessions;
CREATE POLICY studio_terminal_sessions_update ON public.studio_terminal_sessions
  FOR UPDATE USING (auth.uid() = user_id);
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_workspaces_delete ON public.studio_workspaces;
CREATE POLICY studio_workspaces_delete ON public.studio_workspaces
  FOR DELETE USING (auth.uid() = user_id);
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_workspaces_insert ON public.studio_workspaces;
CREATE POLICY studio_workspaces_insert ON public.studio_workspaces
  FOR INSERT WITH CHECK (auth.uid() = user_id);
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_workspaces_select ON public.studio_workspaces;
CREATE POLICY studio_workspaces_select ON public.studio_workspaces
  FOR SELECT USING (auth.uid() = user_id);
-- Source: supabase/migrations/20260101000020_studio_workspaces.sql
DROP POLICY IF EXISTS studio_workspaces_update ON public.studio_workspaces;
CREATE POLICY studio_workspaces_update ON public.studio_workspaces
  FOR UPDATE USING (auth.uid() = user_id);
-- Source: supabase/migrations/20260218000000_rls_missing_14_tables.sql
DROP POLICY IF EXISTS "tax_fee_schedules_admin_all" ON public.tax_fee_schedules;
CREATE POLICY "tax_fee_schedules_admin_all" ON public.tax_fee_schedules
  FOR ALL TO authenticated USING (public.is_admin())
  WITH CHECK (public.is_admin());
-- Source: supabase/migrations/20260218000000_rls_missing_14_tables.sql
DROP POLICY IF EXISTS "tax_fee_schedules_read" ON public.tax_fee_schedules;
CREATE POLICY "tax_fee_schedules_read" ON public.tax_fee_schedules
  FOR SELECT TO authenticated USING (true);
-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
DROP POLICY IF EXISTS "Allow authenticated" ON public.testing_leads;
CREATE POLICY "Allow authenticated" ON public.testing_leads FOR ALL TO authenticated USING (true);
-- Source: supabase/migrations/20260704000001_elevate_core_operations.sql
DROP POLICY IF EXISTS "Admin full access testing_sessions" ON public.testing_sessions;
CREATE POLICY "Admin full access testing_sessions" ON public.testing_sessions FOR ALL USING (auth.role() = 'service_role');
-- Source: supabase/migrations/20260215000001_break_recursion_use_definer_functions.sql
DROP POLICY IF EXISTS "Admins can delete enrollments" ON public.training_enrollments;
CREATE POLICY "Admins can delete enrollments" ON public.training_enrollments
  FOR DELETE TO authenticated
  USING (public.is_admin());
-- Source: supabase/migrations/20260215000001_break_recursion_use_definer_functions.sql
DROP POLICY IF EXISTS "Admins can enroll users" ON public.training_enrollments;
CREATE POLICY "Admins can enroll users" ON public.training_enrollments
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());
-- Source: supabase/migrations/20260126000003_fix_rls_public_access.sql
DROP POLICY IF EXISTS "Admins can manage training_enrollments" ON public.training_enrollments;
CREATE POLICY "Admins can manage training_enrollments"
      ON public.training_enrollments
      FOR ALL
      USING (is_admin());
-- Source: supabase/migrations/20260215000001_break_recursion_use_definer_functions.sql
DROP POLICY IF EXISTS "Admins can update enrollments" ON public.training_enrollments;
CREATE POLICY "Admins can update enrollments" ON public.training_enrollments
  FOR UPDATE TO authenticated
  USING (public.is_admin());
-- Source: supabase/migrations/20260215000001_break_recursion_use_definer_functions.sql
DROP POLICY IF EXISTS "enrollments_partner_read" ON public.training_enrollments;
CREATE POLICY "enrollments_partner_read" ON public.training_enrollments
  FOR SELECT TO authenticated
  USING (
    tenant_id = public.get_current_tenant_id()
    AND EXISTS (
      SELECT 1 FROM apprentice_placements ap
      JOIN shop_staff ss ON ss.shop_id = ap.shop_id
        AND ss.tenant_id = ap.tenant_id
      JOIN shops s ON s.id = ss.shop_id
        AND s.tenant_id = ss.tenant_id
      WHERE ap.student_id = training_enrollments.user_id
        AND ss.user_id = auth.uid()
        AND ss.active = true
        AND s.active = true
    )
  );
-- Source: supabase/migrations/20260126100000_add_admin_rls_policies.sql
DROP POLICY IF EXISTS "enrollments_student_own" ON public.training_enrollments;
CREATE POLICY "enrollments_student_own" ON public.training_enrollments
FOR SELECT TO authenticated
USING (user_id = auth.uid());
-- Source: supabase/migrations/20260126000003_fix_rls_public_access.sql
DROP POLICY IF EXISTS "Instructors can view course enrollments" ON public.training_enrollments;
CREATE POLICY "Instructors can view course enrollments"
      ON public.training_enrollments
      FOR SELECT
      USING (
        is_instructor() OR is_admin()
      );
-- Source: supabase/migrations/20260216000006_fix_enrollments_student_update.sql
DROP POLICY IF EXISTS "Students can create own enrollments" ON public.training_enrollments;
CREATE POLICY "Students can create own enrollments"
  ON public.training_enrollments FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
-- Source: supabase/migrations/20260216000006_fix_enrollments_student_update.sql
DROP POLICY IF EXISTS "Students can update own enrollments" ON public.training_enrollments;
CREATE POLICY "Students can update own enrollments"
  ON public.training_enrollments FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
-- Source: supabase/migrations/20260216000006_fix_enrollments_student_update.sql
DROP POLICY IF EXISTS "Students can view own enrollments" ON public.training_enrollments;
CREATE POLICY "Students can view own enrollments"
  ON public.training_enrollments FOR SELECT TO authenticated
  USING (user_id = auth.uid());
-- Source: supabase/migrations/20260320000006_case_manager_rls.sql
DROP POLICY IF EXISTS "te_case_manager_read" ON public.training_enrollments;
CREATE POLICY "te_case_manager_read" ON public.training_enrollments
  FOR SELECT USING (
    public.is_case_manager()
    AND user_id = ANY(public.get_my_assigned_learner_ids())
  );
-- Source: supabase/migrations/20260216000014_scope_admin_policies_to_tenant.sql
DROP POLICY IF EXISTS "training_enrollments_admin_all" ON public.training_enrollments;
CREATE POLICY "training_enrollments_admin_all" ON public.training_enrollments
  FOR ALL TO authenticated
  USING (
    public.is_admin()

  );
-- Source: supabase/migrations/20260216000009_lesson_progress_partner_visibility.sql
DROP POLICY IF EXISTS "training_enrollments_partner_read" ON public.training_enrollments;
CREATE POLICY "training_enrollments_partner_read" ON public.training_enrollments
  FOR SELECT TO authenticated
  USING (
    tenant_id = public.get_current_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM apprentice_placements ap
      JOIN shop_staff ss ON ss.shop_id = ap.shop_id
                         AND ss.tenant_id = ap.tenant_id
                         AND ss.active = true
      WHERE ap.student_id = training_enrollments.user_id
        AND ap.tenant_id = training_enrollments.tenant_id
        AND ap.status = 'active'
        AND ss.user_id = auth.uid()
    )
  );
-- Source: supabase/migrations/20260320000002_provider_admin_rls.sql
DROP POLICY IF EXISTS "training_enrollments_provider_admin" ON public.training_enrollments;
CREATE POLICY "training_enrollments_provider_admin" ON public.training_enrollments
  FOR SELECT USING (
    public.is_provider_admin()
    AND tenant_id = public.get_my_tenant_id()
  );
-- Source: supabase/migrations/20260126000003_fix_rls_public_access.sql
DROP POLICY IF EXISTS "Users can create own training_enrollments" ON public.training_enrollments;
CREATE POLICY "Users can create own training_enrollments"
      ON public.training_enrollments
      FOR INSERT
      WITH CHECK (auth.uid() = user_id);
-- Source: supabase/migrations/20260126000003_fix_rls_public_access.sql
DROP POLICY IF EXISTS "Users can view own training_enrollments" ON public.training_enrollments;
CREATE POLICY "Users can view own training_enrollments"
      ON public.training_enrollments
      FOR SELECT
      USING (auth.uid() = user_id);
-- Source: supabase/migrations/20260220130003_rls_core_tables.sql
DROP POLICY IF EXISTS enrollments_delete ON public.training_enrollments;
CREATE POLICY enrollments_delete ON public.training_enrollments FOR DELETE
  USING (
    is_super_admin()
  );
-- Source: supabase/migrations/20260220130003_rls_core_tables.sql
DROP POLICY IF EXISTS enrollments_insert ON public.training_enrollments;
CREATE POLICY enrollments_insert ON public.training_enrollments FOR INSERT
  WITH CHECK (
    is_super_admin()
    OR tenant_id = get_current_tenant_id()
  );
-- Source: supabase/migrations/20260220130003_rls_core_tables.sql
DROP POLICY IF EXISTS enrollments_select ON public.training_enrollments;
CREATE POLICY enrollments_select ON public.training_enrollments FOR SELECT
  USING (
    is_super_admin()
    OR tenant_id = get_current_tenant_id()
    OR user_id = auth.uid()   
  );
-- Source: supabase/migrations/20260220130003_rls_core_tables.sql
DROP POLICY IF EXISTS enrollments_update ON public.training_enrollments;
CREATE POLICY enrollments_update ON public.training_enrollments FOR UPDATE
  USING (
    is_super_admin()
    OR tenant_id = get_current_tenant_id()
  );
-- Source: supabase/migrations/20260218200000_lms_activation_chain.sql
DROP POLICY IF EXISTS staff_read_all_enrollments ON public.training_enrollments;
CREATE POLICY staff_read_all_enrollments ON public.training_enrollments
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM profiles 
          WHERE profiles.id = auth.uid() 
          AND profiles.role IN ('admin', 'staff', 'instructor', 'program_holder')
        )
      );
-- Source: supabase/migrations/20260218200000_lms_activation_chain.sql
DROP POLICY IF EXISTS students_read_own_enrollments ON public.training_enrollments;
CREATE POLICY students_read_own_enrollments ON public.training_enrollments
      FOR SELECT TO authenticated
      USING (user_id = auth.uid());
-- Source: supabase/migrations/20260203900000_agreement_enforcement.sql
DROP POLICY IF EXISTS "Staff can verify documents" ON public.user_documents;
CREATE POLICY "Staff can verify documents"
  ON public.user_documents
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid()
      AND profiles.role IN ('admin', 'super_admin', 'staff')
    )
  );
-- Source: supabase/migrations/20260203900000_agreement_enforcement.sql
DROP POLICY IF EXISTS "Users can manage own documents" ON public.user_documents;
CREATE POLICY "Users can manage own documents"
  ON public.user_documents
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
-- Source: supabase/migrations/20260126000003_fix_rls_public_access.sql
DROP POLICY IF EXISTS "Instructors can update student progress" ON public.user_progress;
CREATE POLICY "Instructors can update student progress"
      ON public.user_progress
      FOR UPDATE
      USING (
        is_instructor() OR is_admin()
      );
-- Source: supabase/migrations/20260126000003_fix_rls_public_access.sql
DROP POLICY IF EXISTS "Users can update own progress" ON public.user_progress;
CREATE POLICY "Users can update own progress"
      ON public.user_progress
      FOR UPDATE
      USING (auth.uid() = user_id);
-- Source: supabase/migrations/20260126000003_fix_rls_public_access.sql
DROP POLICY IF EXISTS "Users can view own progress" ON public.user_progress;
CREATE POLICY "Users can view own progress"
      ON public.user_progress
      FOR SELECT
      USING (auth.uid() = user_id);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Users can manage own results" ON public.verification_results;
CREATE POLICY "Users can manage own results" ON public.verification_results
    FOR ALL USING (auth.uid() = created_by OR auth.uid() = reviewed_by);
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Users can manage own verification tasks" ON public.verification_tasks;
CREATE POLICY "Users can manage own verification tasks" ON public.verification_tasks
    FOR ALL USING (auth.uid() = created_by);
-- Source: supabase/migrations/20260217000001_lms_operational_readiness.sql
DROP POLICY IF EXISTS "vp_own_select" ON public.video_progress;
CREATE POLICY "vp_own_select" ON public.video_progress FOR SELECT TO authenticated
  USING (user_id = auth.uid());
-- Source: supabase/migrations/20260217000001_lms_operational_readiness.sql
DROP POLICY IF EXISTS "vp_own_update" ON public.video_progress;
CREATE POLICY "vp_own_update" ON public.video_progress FOR UPDATE TO authenticated
  USING (user_id = auth.uid());
-- Source: supabase/migrations/20260217000001_lms_operational_readiness.sql
DROP POLICY IF EXISTS "vp_own_upsert" ON public.video_progress;
CREATE POLICY "vp_own_upsert" ON public.video_progress FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
-- Source: supabase/migrations/pending/20260716000001_ai_engineering_studio.sql
DROP POLICY IF EXISTS "Users can manage own workflows" ON public.workflow_executions;
CREATE POLICY "Users can manage own workflows" ON public.workflow_executions
    FOR ALL USING (auth.uid() = created_by);
-- Source: supabase/migrations/20260707000003_create_missing_tables.sql
DROP POLICY IF EXISTS "Allow authenticated" ON public.workforce_analytics;
CREATE POLICY "Allow authenticated" ON public.workforce_analytics FOR SELECT TO authenticated USING (true);

COMMIT;
