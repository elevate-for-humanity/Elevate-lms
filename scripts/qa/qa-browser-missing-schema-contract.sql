-- QA-only browser schema repair. Source: read-only production catalog definitions
-- verified 2026-12-26 and the checked-in 20261218080000 / 20261202140000 migrations.
-- No production rows, provider credentials, enrollment records or prices are copied.
-- Install once via QA migration; do not ship as a production migration.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
DO $guard$
BEGIN
  IF to_regclass('private.qa_environment_identity') IS NULL THEN
    RAISE EXCEPTION 'QA browser schema repair refused outside the isolated project';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private.qa_environment_identity WHERE project_ref = 'isdgjcdabhxxozarmxta') OR EXISTS (SELECT 1 FROM private.qa_environment_identity WHERE project_ref <> 'isdgjcdabhxxozarmxta') THEN
    RAISE EXCEPTION 'QA browser schema repair refused outside the isolated project';
  END IF;
END
$guard$;
CREATE TYPE public.step_type_enum AS ENUM ('lesson','quiz','checkpoint','lab','assignment','exam','certification');
ALTER TABLE public.applications ADD COLUMN duplicate_of_application_id uuid REFERENCES public.applications(id);
CREATE TABLE public."completion_rules" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "rule_type" text NOT NULL,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "threshold_value" integer,
  "is_required" boolean DEFAULT true NOT NULL,
  "notes" text,
  CONSTRAINT "completion_rules_entity_type_check" CHECK ((entity_type = ANY (ARRAY['course'::text, 'program'::text]))),
  CONSTRAINT "completion_rules_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."completion_rules" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."completion_rules" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."completion_rules" TO service_role;

CREATE TABLE public."course_modules" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "course_id" uuid NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "order_index" integer NOT NULL,
  "duration_minutes" integer,
  "content" text,
  "video_url" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "duration" text,
  "is_required" boolean DEFAULT false,
  "order" integer DEFAULT 0,
  "type" text,
  "is_published" boolean DEFAULT true NOT NULL,
  "available_from" timestamp with time zone,
  "is_draft" boolean DEFAULT false NOT NULL,
  "org_id" uuid,
  "domain_key" text,
  "target_hours" numeric,
  "slug" text NOT NULL,
  "created_by" uuid,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  CONSTRAINT "course_modules_course_id_order_index_key" UNIQUE (course_id, order_index),
  CONSTRAINT "course_modules_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."course_modules" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."course_modules" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."course_modules" TO service_role;

CREATE TABLE public."curriculum_lessons" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "program_id" uuid,
  "course_id" uuid,
  "module_id" uuid,
  "lesson_slug" text NOT NULL,
  "lesson_title" text NOT NULL,
  "lesson_order" integer DEFAULT 0 NOT NULL,
  "module_order" integer DEFAULT 0 NOT NULL,
  "module_title" text,
  "script_text" text,
  "key_terms" jsonb DEFAULT '[]'::jsonb,
  "job_application" text,
  "watch_for" jsonb DEFAULT '[]'::jsonb,
  "diagram_ref" text,
  "video_file" text,
  "audio_file" text,
  "caption_file" text,
  "diagram_file" text,
  "duration_minutes" integer,
  "status" text DEFAULT 'published'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "credential_domain_id" uuid,
  "summary_text" text,
  "reflection_prompt" text,
  "competency_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "competency_keys" text[] DEFAULT '{}'::text[] NOT NULL,
  "lesson_plan_id" uuid,
  "review_submitted_at" timestamp with time zone,
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "review_notes" text,
  "step_type" step_type_enum DEFAULT 'lesson'::step_type_enum NOT NULL,
  "passing_score" integer DEFAULT 70 NOT NULL,
  "review_status" text DEFAULT 'draft'::text NOT NULL,
  "review_rejected_reason" text,
  "review_rejected_at" timestamp with time zone,
  "review_approved_at" timestamp with time zone,
  "quiz_questions" jsonb,
  "required_skill_id" uuid,
  "required_reps" integer DEFAULT 1 NOT NULL,
  "requires_verification" boolean DEFAULT true NOT NULL,
  "competency_checks" jsonb,
  "is_checkpoint_gate" boolean DEFAULT false NOT NULL,
  "resources" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "content" jsonb,
  "media_asset_id" uuid,
  CONSTRAINT "chk_cl_rejection_complete" CHECK (((status <> 'rejected'::text) OR ((reviewed_at IS NOT NULL) AND (review_notes IS NOT NULL) AND (review_notes <> ''::text)))),
  CONSTRAINT "chk_curriculum_lessons_status" CHECK ((status = ANY (ARRAY['draft'::text, 'pending_review'::text, 'published'::text, 'rejected'::text]))),
  CONSTRAINT "curriculum_lessons_course_id_lesson_order_key" UNIQUE (course_id, lesson_order),
  CONSTRAINT "curriculum_lessons_course_id_lesson_slug_key" UNIQUE (course_id, lesson_slug),
  CONSTRAINT "curriculum_lessons_pkey" PRIMARY KEY (id),
  CONSTRAINT "curriculum_lessons_program_id_lesson_slug_key" UNIQUE (program_id, lesson_slug),
  CONSTRAINT "curriculum_lessons_script_text_not_empty" CHECK (((script_text IS NULL) OR (length(TRIM(BOTH FROM script_text)) >= 1)))
);
ALTER TABLE public."curriculum_lessons" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."curriculum_lessons" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."curriculum_lessons" TO service_role;

CREATE TABLE public."modules" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "program_id" uuid NOT NULL,
  "title" text NOT NULL,
  "summary" text,
  "order_index" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT timezone('utc'::text, now()),
  "updated_at" timestamp with time zone DEFAULT timezone('utc'::text, now()),
  "description" text,
  "tenant_id" uuid,
  "course_id" uuid,
  "slug" text NOT NULL,
  "module_type" text DEFAULT 'lesson'::text NOT NULL,
  "duration_hours" numeric,
  "is_required" boolean DEFAULT true NOT NULL,
  CONSTRAINT "modules_module_type_check" CHECK ((module_type = ANY (ARRAY['lesson'::text, 'scorm'::text, 'assessment'::text, 'lab'::text, 'checkpoint'::text]))),
  CONSTRAINT "modules_pkey" PRIMARY KEY (id),
  CONSTRAINT "modules_program_id_order_index_key" UNIQUE (program_id, order_index)
);
ALTER TABLE public."modules" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."modules" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."modules" TO service_role;

CREATE TABLE public."microcourse_providers" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid,
  "provider_key" text NOT NULL,
  "display_name" text NOT NULL,
  "stripe_account_id" text,
  "transfers_capability_status" text DEFAULT 'inactive'::text NOT NULL,
  "onboarding_status" text DEFAULT 'not_started'::text NOT NULL,
  "active" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "provider_account_id" text,
  CONSTRAINT "microcourse_providers_onboarding_status_check" CHECK ((onboarding_status = ANY (ARRAY['not_started'::text, 'pending'::text, 'complete'::text, 'restricted'::text]))),
  CONSTRAINT "microcourse_providers_pkey" PRIMARY KEY (id),
  CONSTRAINT "microcourse_providers_provider_key_check" CHECK ((provider_key ~ '^[a-z0-9-]+$'::text)),
  CONSTRAINT "microcourse_providers_provider_key_key" UNIQUE (provider_key),
  CONSTRAINT "microcourse_providers_stripe_account_id_check" CHECK (((stripe_account_id IS NULL) OR (stripe_account_id ~ '^acct_'::text))),
  CONSTRAINT "microcourse_providers_stripe_account_id_key" UNIQUE (stripe_account_id),
  CONSTRAINT "microcourse_providers_transfers_capability_status_check" CHECK ((transfers_capability_status = ANY (ARRAY['inactive'::text, 'pending'::text, 'active'::text, 'restricted'::text])))
);
ALTER TABLE public."microcourse_providers" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."microcourse_providers" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."microcourse_providers" TO service_role;

CREATE TABLE public."microcourses" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "provider_id" uuid NOT NULL,
  "course_id" uuid,
  "slug" text NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "category" text NOT NULL,
  "duration_hours" numeric(8,2),
  "is_free" boolean DEFAULT false NOT NULL,
  "provider_cost_cents" integer DEFAULT 0 NOT NULL,
  "markup_bps" integer DEFAULT 5000 NOT NULL,
  "retail_price_cents" integer GENERATED ALWAYS AS ((((((provider_cost_cents)::bigint * (10000 + markup_bps)) + 9999) / 10000))::integer) STORED,
  "currency" text DEFAULT 'usd'::text NOT NULL,
  "stripe_product_id" text,
  "stripe_price_id" text,
  "bnpl_enabled" boolean DEFAULT true NOT NULL,
  "provider_enrollment_url" text,
  "image_url" text,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "provider_product_id" text,
  "provider_price_id" text,
  CONSTRAINT "microcourses_active_paid_requires_cost" CHECK (((status <> 'active'::text) OR is_free OR (provider_cost_cents > 0))),
  CONSTRAINT "microcourses_check" CHECK ((is_free = (provider_cost_cents = 0))),
  CONSTRAINT "microcourses_currency_check" CHECK (((currency = lower(currency)) AND (length(currency) = 3))),
  CONSTRAINT "microcourses_duration_hours_check" CHECK (((duration_hours IS NULL) OR (duration_hours > (0)::numeric))),
  CONSTRAINT "microcourses_markup_bps_check" CHECK ((markup_bps = 5000)),
  CONSTRAINT "microcourses_pkey" PRIMARY KEY (id),
  CONSTRAINT "microcourses_provider_cost_cents_check" CHECK ((provider_cost_cents >= 0)),
  CONSTRAINT "microcourses_slug_check" CHECK ((slug ~ '^[a-z0-9-]+$'::text)),
  CONSTRAINT "microcourses_slug_key" UNIQUE (slug),
  CONSTRAINT "microcourses_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'paused'::text, 'archived'::text]))),
  CONSTRAINT "microcourses_stripe_price_id_key" UNIQUE (stripe_price_id),
  CONSTRAINT "microcourses_stripe_product_id_key" UNIQUE (stripe_product_id)
);
ALTER TABLE public."microcourses" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."microcourses" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."microcourses" TO service_role;

CREATE TABLE public."studio_conversations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "title" text DEFAULT 'New Conversation'::text NOT NULL,
  "messages" jsonb DEFAULT '[]'::jsonb,
  "config" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "studio_conversations_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."studio_conversations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."studio_conversations" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."studio_conversations" TO service_role;

CREATE TABLE public."follow_up_reminders" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "due_at" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "type" text NOT NULL,
  "lead_id" uuid,
  "application_id" uuid,
  "assigned_user_id" uuid,
  "note" text,
  CONSTRAINT "follow_up_reminders_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."follow_up_reminders" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."follow_up_reminders" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."follow_up_reminders" TO service_role;

CREATE TABLE public."staff_notifications" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "type" text,
  "title" text,
  "message" text,
  "severity" text,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "staff_notifications_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."staff_notifications" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."staff_notifications" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."staff_notifications" TO service_role;

CREATE TABLE public."email_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid,
  "action" text,
  "details" jsonb,
  "ip_address" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "provider" text,
  "status" text,
  "campaign_id" text,
  "error_message" text,
  "recipient_email" text,
  "recipient_id" uuid,
  "sent_at" timestamp with time zone,
  "subject" text,
  "workflow_id" text,
  "error" text,
  "message_id" text,
  "metadata" jsonb,
  "org_id" uuid,
  "recipient" text,
  "to" text,
  "type" text,
  "email_type" text,
  CONSTRAINT "email_logs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."email_logs" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."email_logs" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."email_logs" TO service_role;

CREATE TABLE public."products" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" character varying(255) NOT NULL,
  "slug" character varying(255) NOT NULL,
  "description" text,
  "price" numeric(10,2) DEFAULT 0 NOT NULL,
  "type" character varying(50) DEFAULT 'digital'::character varying,
  "category" character varying(100),
  "image_url" text,
  "stripe_price_id" character varying(255),
  "is_active" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now(),
  "audiences" text[] DEFAULT '{}'::text[],
  "features" text[] DEFAULT '{}'::text[],
  "tags" text[] DEFAULT '{}'::text[],
  "is_featured" boolean DEFAULT false,
  "badge" text,
  "sort_order" integer DEFAULT 0,
  "inventory_quantity" integer DEFAULT 0,
  "track_inventory" boolean DEFAULT false,
  "requires_shipping" boolean DEFAULT false,
  "stripe_product_id" text,
  "billing_type" text DEFAULT 'one_time'::text,
  "recurring_interval" text,
  "trial_days" integer DEFAULT 0,
  "license_type" text,
  "seat_limit" integer,
  "requires_approval" boolean DEFAULT false,
  "compare_price" numeric(10,2),
  "setup_fee" numeric(10,2) DEFAULT 0,
  "currency" text DEFAULT 'usd'::text,
  "short_description" text,
  "icon" text,
  "demo_url" text,
  "documentation_url" text,
  "tenant_id" uuid,
  "stripe_deposit_price_id" text,
  "price_cents" integer,
  "long_description" text,
  "ideal_for" text,
  "apps_included" jsonb DEFAULT '[]'::jsonb,
  "setup_fee_cents" integer DEFAULT 0,
  "catalog_group" text DEFAULT 'store'::text,
  "provider_price_id" character varying(255),
  "provider_product_id" text,
  "provider_deposit_price_id" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  CONSTRAINT "products_billing_type_check" CHECK ((billing_type = ANY (ARRAY['one_time'::text, 'subscription'::text, 'usage'::text]))),
  CONSTRAINT "products_license_type_check" CHECK ((license_type = ANY (ARRAY['managed'::text, 'source_use'::text, 'enterprise'::text, NULL::text]))),
  CONSTRAINT "products_pkey" PRIMARY KEY (id),
  CONSTRAINT "products_recurring_interval_check" CHECK ((recurring_interval = ANY (ARRAY['month'::text, 'year'::text, NULL::text]))),
  CONSTRAINT "products_slug_key" UNIQUE (slug)
);
ALTER TABLE public."products" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."products" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."products" TO service_role;

CREATE TABLE public."apprentice_skills" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "category_id" uuid,
  "program_id" uuid,
  "name" text NOT NULL,
  "description" text,
  "order" integer DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "apprentice_skills_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."apprentice_skills" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."apprentice_skills" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."apprentice_skills" TO service_role;

CREATE TABLE public."credential_exam_domains" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "credential_id" uuid NOT NULL,
  "domain_key" text NOT NULL,
  "domain_name" text NOT NULL,
  "description" text,
  "weight_percent" integer DEFAULT 0 NOT NULL,
  "question_count" integer,
  "required_pass_count" integer,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "credential_exam_domains_credential_id_domain_key_key" UNIQUE (credential_id, domain_key),
  CONSTRAINT "credential_exam_domains_pkey" PRIMARY KEY (id),
  CONSTRAINT "credential_exam_domains_weight_percent_check" CHECK (((weight_percent >= 0) AND (weight_percent <= 100)))
);
ALTER TABLE public."credential_exam_domains" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."credential_exam_domains" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."credential_exam_domains" TO service_role;

CREATE TABLE public."crm_leads" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "full_name" text NOT NULL,
  "email" text NOT NULL,
  "phone" text,
  "source" text DEFAULT 'website'::text NOT NULL,
  "source_detail" text,
  "role" text DEFAULT 'student'::text NOT NULL,
  "program_slug" text,
  "stage" text DEFAULT 'new'::text NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "priority" text DEFAULT 'normal'::text NOT NULL,
  "qualified" boolean,
  "funding_interest" boolean,
  "self_pay_interest" boolean,
  "application_id" uuid,
  "profile_id" uuid,
  "enrollment_id" uuid,
  "owner_user_id" uuid,
  "notes" text,
  "last_contact_at" timestamp with time zone,
  CONSTRAINT "crm_leads_email_key" UNIQUE (email),
  CONSTRAINT "crm_leads_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."crm_leads" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."crm_leads" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."crm_leads" TO service_role;

CREATE TABLE public."curriculum_lesson_plans" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "program_id" uuid NOT NULL,
  "lesson_slug" text NOT NULL,
  "lesson_title" text NOT NULL,
  "learning_objective" text NOT NULL,
  "cognitive_level" text NOT NULL,
  "primary_competency_key" text NOT NULL,
  "supporting_competency_keys" text[] DEFAULT '{}'::text[] NOT NULL,
  "key_concepts" text[] DEFAULT '{}'::text[] NOT NULL,
  "required_distinctions" text[] DEFAULT '{}'::text[] NOT NULL,
  "avoided_misconceptions" text[] DEFAULT '{}'::text[] NOT NULL,
  "exam_domain" text,
  "exam_subdomain" text,
  "estimated_minutes" integer DEFAULT 15 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "chk_cognitive_level" CHECK ((cognitive_level = ANY (ARRAY['remember'::text, 'understand'::text, 'apply'::text, 'analyze'::text, 'evaluate'::text, 'create'::text]))),
  CONSTRAINT "curriculum_lesson_plans_pkey" PRIMARY KEY (id),
  CONSTRAINT "curriculum_lesson_plans_program_id_lesson_slug_key" UNIQUE (program_id, lesson_slug)
);
ALTER TABLE public."curriculum_lesson_plans" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."curriculum_lesson_plans" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."curriculum_lesson_plans" TO service_role;

CREATE TABLE public."media_assets" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid DEFAULT (current_setting('app.current_tenant_id'::text, true))::uuid NOT NULL,
  "asset_type" text NOT NULL,
  "title" text,
  "description" text,
  "storage_bucket" text,
  "storage_path" text NOT NULL,
  "public_url" text,
  "mime_type" text,
  "file_size_bytes" bigint,
  "width" integer,
  "height" integer,
  "duration_seconds" numeric(8,2),
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "tags" text[] DEFAULT '{}'::text[],
  "source_job_id" uuid,
  "course_id" uuid,
  "lesson_id" uuid,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "org_id" uuid,
  "type" text,
  "status" text DEFAULT 'active'::text,
  "deleted_at" timestamp with time zone,
  "transcript" text,
  CONSTRAINT "media_assets_asset_type_check" CHECK ((asset_type = ANY (ARRAY['video'::text, 'image'::text, 'audio'::text, 'document'::text, 'thumbnail'::text]))),
  CONSTRAINT "media_assets_pkey" PRIMARY KEY (id),
  CONSTRAINT "media_assets_type_check" CHECK ((type = ANY (ARRAY['video'::text, 'audio'::text, 'image'::text, 'document'::text, 'other'::text])))
);
ALTER TABLE public."media_assets" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."media_assets" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."media_assets" TO service_role;

CREATE TABLE public."skill_categories" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "program_id" uuid,
  "progress" text,
  "skills" text,
  "status" text DEFAULT 'active'::text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "name" text,
  "description" text,
  "order" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "skill_categories_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."skill_categories" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."skill_categories" FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public."skill_categories" TO service_role;

ALTER TABLE public."course_modules" ADD CONSTRAINT "course_modules_course_id_fkey" FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE;
ALTER TABLE public."course_modules" ADD CONSTRAINT "course_modules_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public."course_modules" ADD CONSTRAINT "course_modules_org_id_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE SET NULL;
ALTER TABLE public."curriculum_lessons" ADD CONSTRAINT "curriculum_lessons_media_asset_id_fkey" FOREIGN KEY (media_asset_id) REFERENCES media_assets(id) ON DELETE SET NULL;
ALTER TABLE public."curriculum_lessons" ADD CONSTRAINT "curriculum_lessons_module_id_fkey" FOREIGN KEY (module_id) REFERENCES modules(id);
ALTER TABLE public."curriculum_lessons" ADD CONSTRAINT "curriculum_lessons_program_id_fkey" FOREIGN KEY (program_id) REFERENCES programs(id);
ALTER TABLE public."curriculum_lessons" ADD CONSTRAINT "curriculum_lessons_required_skill_id_fkey" FOREIGN KEY (required_skill_id) REFERENCES apprentice_skills(id) ON DELETE SET NULL;
ALTER TABLE public."curriculum_lessons" ADD CONSTRAINT "curriculum_lessons_reviewed_by_fkey" FOREIGN KEY (reviewed_by) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."curriculum_lessons" ADD CONSTRAINT "fk_cl_lesson_plan_id" FOREIGN KEY (lesson_plan_id) REFERENCES curriculum_lesson_plans(id) ON DELETE SET NULL;
ALTER TABLE public."curriculum_lessons" ADD CONSTRAINT "fk_curriculum_lessons_domain" FOREIGN KEY (credential_domain_id) REFERENCES credential_exam_domains(id) ON DELETE SET NULL;
ALTER TABLE public."modules" ADD CONSTRAINT "modules_course_id_fkey" FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE SET NULL;
ALTER TABLE public."modules" ADD CONSTRAINT "modules_program_id_fkey" FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE;
ALTER TABLE public."modules" ADD CONSTRAINT "modules_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id);
ALTER TABLE public."microcourse_providers" ADD CONSTRAINT "microcourse_providers_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;
ALTER TABLE public."microcourses" ADD CONSTRAINT "microcourses_course_id_fkey" FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE SET NULL;
ALTER TABLE public."microcourses" ADD CONSTRAINT "microcourses_provider_id_fkey" FOREIGN KEY (provider_id) REFERENCES microcourse_providers(id) ON DELETE RESTRICT;
ALTER TABLE public."studio_conversations" ADD CONSTRAINT "studio_conversations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public."follow_up_reminders" ADD CONSTRAINT "follow_up_reminders_application_id_fkey" FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE CASCADE;
ALTER TABLE public."follow_up_reminders" ADD CONSTRAINT "follow_up_reminders_assigned_user_id_fkey" FOREIGN KEY (assigned_user_id) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."follow_up_reminders" ADD CONSTRAINT "follow_up_reminders_lead_id_fkey" FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE CASCADE;
ALTER TABLE public."products" ADD CONSTRAINT "products_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id);
ALTER TABLE public."apprentice_skills" ADD CONSTRAINT "apprentice_skills_category_id_fkey" FOREIGN KEY (category_id) REFERENCES skill_categories(id) ON DELETE CASCADE;
ALTER TABLE public."credential_exam_domains" ADD CONSTRAINT "credential_exam_domains_credential_id_fkey" FOREIGN KEY (credential_id) REFERENCES credential_registry(id) ON DELETE CASCADE;
ALTER TABLE public."crm_leads" ADD CONSTRAINT "crm_leads_application_id_fkey" FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE SET NULL;
ALTER TABLE public."crm_leads" ADD CONSTRAINT "crm_leads_enrollment_id_fkey" FOREIGN KEY (enrollment_id) REFERENCES program_enrollments(id) ON DELETE SET NULL;
ALTER TABLE public."crm_leads" ADD CONSTRAINT "crm_leads_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."crm_leads" ADD CONSTRAINT "crm_leads_profile_id_fkey" FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE public."curriculum_lesson_plans" ADD CONSTRAINT "curriculum_lesson_plans_program_id_fkey" FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE;
ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id);
ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_org_id_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;

CREATE INDEX apprentice_skills_category_id_idx ON public.apprentice_skills USING btree (category_id);
CREATE INDEX apprentice_skills_program_id_idx ON public.apprentice_skills USING btree (program_id);
CREATE INDEX idx_completion_rules_entity ON public.completion_rules USING btree (entity_type, entity_id) WHERE (is_active = true);
CREATE UNIQUE INDEX idx_completion_rules_entity_type_active ON public.completion_rules USING btree (entity_type, entity_id, rule_type) WHERE (is_active = true);
CREATE INDEX course_modules_course_id_idx ON public.course_modules USING btree (course_id);
CREATE UNIQUE INDEX course_modules_course_id_slug_idx ON public.course_modules USING btree (course_id, slug);
CREATE INDEX idx_course_modules_order_index ON public.course_modules USING btree (course_id, order_index);
CREATE INDEX idx_course_modules_org_id ON public.course_modules USING btree (org_id);
CREATE INDEX idx_fk_course_modules_ad1cda655c ON public.course_modules USING btree (created_by);
CREATE INDEX idx_ced_credential ON public.credential_exam_domains USING btree (credential_id);
CREATE UNIQUE INDEX crm_leads_normalized_email_uidx ON public.crm_leads USING btree (lower(btrim(email))) WHERE (NULLIF(btrim(email), ''::text) IS NOT NULL);
CREATE INDEX idx_crm_leads_app_id ON public.crm_leads USING btree (application_id);
CREATE INDEX idx_crm_leads_priority ON public.crm_leads USING btree (priority);
CREATE INDEX idx_crm_leads_stage ON public.crm_leads USING btree (stage);
CREATE INDEX idx_crm_leads_status ON public.crm_leads USING btree (status);
CREATE INDEX idx_fk_crm_leads_3272607233af ON public.crm_leads USING btree (owner_user_id);
CREATE INDEX idx_fk_crm_leads_4efe90fdca8b ON public.crm_leads USING btree (enrollment_id);
CREATE INDEX idx_fk_crm_leads_5acb0239d5ca ON public.crm_leads USING btree (profile_id);
CREATE INDEX idx_lesson_plans_primary_competency ON public.curriculum_lesson_plans USING btree (primary_competency_key);
CREATE INDEX idx_lesson_plans_program_id ON public.curriculum_lesson_plans USING btree (program_id);
CREATE INDEX idx_curriculum_lessons_checkpoint_gate ON public.curriculum_lessons USING btree (program_id, step_type, lesson_order) WHERE (step_type = 'checkpoint'::step_type_enum);
CREATE INDEX idx_curriculum_lessons_competency_keys ON public.curriculum_lessons USING gin (competency_keys);
CREATE INDEX idx_curriculum_lessons_lesson_plan_id ON public.curriculum_lessons USING btree (lesson_plan_id) WHERE (lesson_plan_id IS NOT NULL);
CREATE INDEX idx_curriculum_lessons_module ON public.curriculum_lessons USING btree (module_id);
CREATE INDEX idx_curriculum_lessons_module_order ON public.curriculum_lessons USING btree (course_id, module_order, lesson_order);
CREATE INDEX idx_curriculum_lessons_order ON public.curriculum_lessons USING btree (program_id, module_order, lesson_order);
CREATE INDEX idx_curriculum_lessons_pending_review ON public.curriculum_lessons USING btree (review_submitted_at) WHERE (status = 'pending_review'::text);
CREATE INDEX idx_curriculum_lessons_program ON public.curriculum_lessons USING btree (program_id);
CREATE INDEX idx_curriculum_lessons_program_step ON public.curriculum_lessons USING btree (program_id, step_type);
CREATE INDEX idx_curriculum_lessons_required_skill ON public.curriculum_lessons USING btree (required_skill_id) WHERE (required_skill_id IS NOT NULL);
CREATE INDEX idx_curriculum_lessons_step_type ON public.curriculum_lessons USING btree (step_type);
CREATE INDEX idx_fk_curriculum_lessons_53ab655cf17d ON public.curriculum_lessons USING btree (credential_domain_id);
CREATE INDEX idx_fk_curriculum_lessons_e7d8d9a9081a ON public.curriculum_lessons USING btree (reviewed_by);
CREATE INDEX idx_fk_curriculum_lessons_eb1308ec8a78 ON public.curriculum_lessons USING btree (media_asset_id);
CREATE INDEX idx_fk_follow_up_reminders_88fcf3307667 ON public.follow_up_reminders USING btree (assigned_user_id);
CREATE INDEX idx_fur_app_id ON public.follow_up_reminders USING btree (application_id);
CREATE INDEX idx_fur_due_at ON public.follow_up_reminders USING btree (due_at);
CREATE INDEX idx_fur_lead_id ON public.follow_up_reminders USING btree (lead_id);
CREATE INDEX idx_fur_status ON public.follow_up_reminders USING btree (status);
CREATE INDEX idx_fk_media_assets_6efb9bbe3447 ON public.media_assets USING btree (created_by);
CREATE INDEX idx_media_assets_course ON public.media_assets USING btree (course_id) WHERE (course_id IS NOT NULL);
CREATE INDEX idx_media_assets_lesson ON public.media_assets USING btree (lesson_id) WHERE (lesson_id IS NOT NULL);
CREATE INDEX idx_media_assets_org_id ON public.media_assets USING btree (org_id);
CREATE INDEX idx_media_assets_tags ON public.media_assets USING gin (tags);
CREATE INDEX idx_media_assets_tenant ON public.media_assets USING btree (tenant_id);
CREATE INDEX idx_media_assets_type ON public.media_assets USING btree (asset_type);
CREATE INDEX media_assets_approved_home_hero_created_idx ON public.media_assets USING btree (created_at DESC) WHERE ((status = 'active'::text) AND (metadata @> '{"kind": "homepage-hero-commercial", "approved": true, "qa_approved": true, "homepage_hero": true}'::jsonb));
CREATE INDEX media_assets_org_status_created_idx ON public.media_assets USING btree (org_id, status, created_at DESC);
CREATE UNIQUE INDEX media_assets_org_storage_path_unique_idx ON public.media_assets USING btree (org_id, storage_path) WHERE (deleted_at IS NULL);
CREATE UNIQUE INDEX media_assets_source_job_unique ON public.media_assets USING btree (source_job_id) WHERE (source_job_id IS NOT NULL);
CREATE INDEX idx_fk_microcourse_providers_18b2f4e158 ON public.microcourse_providers USING btree (organization_id);
CREATE INDEX idx_fk_microcourses_bda407bd74 ON public.microcourses USING btree (course_id);
CREATE INDEX idx_fk_microcourses_c691ce93ea ON public.microcourses USING btree (provider_id);
CREATE INDEX microcourses_catalog_idx ON public.microcourses USING btree (status, category);
CREATE INDEX idx_modules_course ON public.modules USING btree (course_id);
CREATE INDEX idx_modules_program_id ON public.modules USING btree (program_id);
CREATE INDEX idx_modules_program_order ON public.modules USING btree (program_id, order_index);
CREATE UNIQUE INDEX idx_modules_program_slug ON public.modules USING btree (program_id, slug) WHERE (slug IS NOT NULL);
CREATE INDEX idx_modules_tenant_id ON public.modules USING btree (tenant_id);
CREATE UNIQUE INDEX uq_modules_program_slug ON public.modules USING btree (program_id, slug);
CREATE INDEX idx_products_billing_type ON public.products USING btree (billing_type);
CREATE INDEX idx_products_catalog ON public.products USING btree (catalog_group, is_active, sort_order);
CREATE INDEX idx_products_category ON public.products USING btree (category);
CREATE INDEX idx_products_slug ON public.products USING btree (slug);
CREATE INDEX idx_products_stripe_product_id ON public.products USING btree (stripe_product_id);
CREATE INDEX idx_products_tenant_id ON public.products USING btree (tenant_id);
CREATE INDEX idx_studio_conversations_updated ON public.studio_conversations USING btree (updated_at DESC);
CREATE INDEX idx_studio_conversations_user ON public.studio_conversations USING btree (user_id);

CREATE OR REPLACE FUNCTION public.auto_populate_tenant_id()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_tenant_id uuid;
BEGIN
  -- Tier 1: tenant_id already provided
  IF NEW.tenant_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  -- Tier 2: authenticated user context exists
  IF auth.uid() IS NOT NULL THEN
    SELECT tenant_id INTO v_tenant_id
    FROM public.profiles
    WHERE id = auth.uid();

    IF v_tenant_id IS NOT NULL THEN
      NEW.tenant_id := v_tenant_id;
      RETURN NEW;
    END IF;
  END IF;

  -- Tier 3: fallback to default Elevate tenant (for service role / system operations)
  SELECT id INTO v_tenant_id
  FROM public.tenants
  WHERE slug = 'elevate-for-humanity'
  LIMIT 1;

  NEW.tenant_id := v_tenant_id;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.auto_populate_tenant_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_populate_tenant_id() TO service_role;

CREATE OR REPLACE FUNCTION public.invalidate_course_review_from_authoring_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_course_id uuid;
begin
  v_course_id := coalesce(new.course_id, old.course_id);
  if v_course_id is null then return coalesce(new, old); end if;
  update public.courses
  set review_status='draft', submitted_for_review_at=null, submitted_by=null, reviewed_at=null, reviewed_by=null, review_notes=null, updated_at=now()
  where id=v_course_id and coalesce(review_status,'draft') <> 'draft';
  return coalesce(new, old);
end;
$function$;
REVOKE ALL ON FUNCTION public.invalidate_course_review_from_authoring_change() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invalidate_course_review_from_authoring_change() TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_course_id_not_null()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_has_course boolean;
BEGIN
  -- Only enforce if the program already has a courses row
  SELECT EXISTS (
    SELECT 1 FROM public.courses WHERE program_id = NEW.program_id
  ) INTO v_has_course;

  IF v_has_course AND NEW.course_id IS NULL THEN
    RAISE EXCEPTION
      'COURSE_ID_REQUIRED: curriculum_lesson for program % must have course_id set. '
      'Program has a courses row — backfill course_id before inserting.',
      NEW.program_id;
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.enforce_course_id_not_null() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_course_id_not_null() TO service_role;

CREATE OR REPLACE FUNCTION public.update_studio_conversations_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.update_studio_conversations_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_studio_conversations_updated_at() TO service_role;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO service_role;

CREATE OR REPLACE FUNCTION public.verified_admissions_crm_enrollment(target_application uuid)
 RETURNS TABLE(canonical_application uuid, learner uuid, enrollment uuid, program uuid, slug text, email text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select a.id, a.user_id, e.id, p.id, p.slug, lower(btrim(a.email))
  from public.applications request
  join public.applications a on a.id = coalesce(request.duplicate_of_application_id, request.id)
  join public.program_enrollments e on e.id = a.enrollment_id
  join public.programs p on p.id = e.program_id
  join public.profiles profile on profile.id = a.user_id
  where request.id = target_application
    and (request.id = a.id or (request.duplicate_of_application_id = a.id
      and request.enrollment_id is null and request.revoked_at is null
      and request.user_id = a.user_id and lower(btrim(request.email)) = lower(btrim(a.email))
      and (request.program_id is null or request.program_id = p.id)
      and (nullif(request.program_slug, '') is null or request.program_slug = p.slug)))
    and a.status in ('approved', 'enrolled')
    and a.revoked_at is null and a.duplicate_of_application_id is null
    and nullif(btrim(a.email), '') is not null
    and lower(btrim(profile.email)) = lower(btrim(a.email))
    and a.user_id = coalesce(e.user_id, e.student_id)
    and (e.student_id is null or e.student_id = a.user_id)
    and (a.program_id = p.id or (a.program_id is null and a.program_slug = p.slug))
    and (nullif(a.program_slug, '') is null or a.program_slug = p.slug)
    and (nullif(e.program_slug, '') is null or e.program_slug = p.slug)
    and e.revoked_at is null and e.cancelled_at is null
    and e.status in ('active', 'enrolled', 'paused', 'completed', 'graduated')
    and coalesce(e.enrollment_state, '') not in ('withdrawn', 'cancelled', 'revoked', 'refunded');
$function$;
REVOKE ALL ON FUNCTION public.verified_admissions_crm_enrollment(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verified_admissions_crm_enrollment(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.project_linked_enrollment_before_lead_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  linked_enrollment uuid;
  verified record;
begin
  if tg_op = 'INSERT' or new.email is distinct from old.email then
    new.email := lower(btrim(new.email));
  end if;
  if new.application_id is null then return new; end if;
  if tg_op = 'UPDATE' and old.application_id is not null
     and old.application_id is distinct from new.application_id then
    -- The intake worker may have read the prior application before approval.
    -- Serialize against that approval and require a fresh ownership decision.
    select a.enrollment_id into linked_enrollment from public.applications a
      where a.id = old.application_id for share nowait;
    if linked_enrollment is not null then
      raise exception using errcode = '40001', message = 'The prior application has an enrollment. Reload CRM ownership before retrying.';
    end if;
  end if;
  if tg_op = 'INSERT' or new.application_id is distinct from old.application_id then
    -- A concurrent update either sees this lead or causes a retry instead of
    -- waiting while holding the locks in the opposite order.
    select a.enrollment_id into linked_enrollment from public.applications a
      where a.id = new.application_id for share nowait;
    perform 1 from public.program_enrollments where id = linked_enrollment for share nowait;
  end if;
  select * into verified from public.verified_admissions_crm_enrollment(new.application_id);
  if not found then return new; end if;
  -- A child record can supply only an explicitly declared duplicate, never a
  -- distinct application. Require corroborating identity on the lead itself.
  if new.application_id <> verified.canonical_application then
    if new.enrollment_id is not null or new.profile_id is distinct from verified.learner
       or new.program_slug is distinct from verified.slug or lower(btrim(new.email)) is distinct from verified.email
       or new.stage in ('converted', 'lost') or new.status in ('won', 'lost', 'closed')
       or exists (select 1 from public.crm_leads other where other.application_id = verified.canonical_application
                     and other.id is distinct from new.id) then return new; end if;
    perform 1 from public.applications where id = verified.canonical_application for share nowait;
    perform 1 from public.program_enrollments where id = verified.enrollment for share nowait;
    -- Re-read after acquiring both locks; a concurrent correction may have changed the canonical relationship.
    select * into verified from public.verified_admissions_crm_enrollment(new.application_id)
     where canonical_application = verified.canonical_application and enrollment = verified.enrollment;
    if not found then return new; end if;
    new.application_id := verified.canonical_application;
  end if;
  if lower(btrim(new.email)) = verified.email
     and (nullif(new.program_slug, '') is null or new.program_slug = verified.slug)
     and (new.profile_id is null or new.profile_id = verified.learner)
     and (new.enrollment_id is null or new.enrollment_id = verified.enrollment)
     and (new.stage, new.status, new.profile_id, new.enrollment_id, new.program_slug)
       is distinct from ('converted'::text, 'won'::text, verified.learner, verified.enrollment, verified.slug) then
    new.updated_at := now();
    new.stage := 'converted';
    new.status := 'won';
    new.profile_id := verified.learner;
    new.enrollment_id := verified.enrollment;
    new.program_slug := verified.slug;
  end if;
  return new;
end;
$function$;
REVOKE ALL ON FUNCTION public.project_linked_enrollment_before_lead_write() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.project_linked_enrollment_before_lead_write() TO service_role;

CREATE TRIGGER trg_course_modules_invalidate_review_insert_delete AFTER INSERT OR DELETE ON public.course_modules FOR EACH ROW EXECUTE FUNCTION public.invalidate_course_review_from_authoring_change();
CREATE TRIGGER trg_course_modules_invalidate_review_update AFTER UPDATE OF title, description, order_index, domain_key, target_hours, is_required ON public.course_modules FOR EACH ROW EXECUTE FUNCTION public.invalidate_course_review_from_authoring_change();
CREATE TRIGGER trg_enforce_course_id_not_null BEFORE INSERT OR UPDATE ON public.curriculum_lessons FOR EACH ROW EXECUTE FUNCTION public.enforce_course_id_not_null();
CREATE TRIGGER trg_auto_tenant_modules BEFORE INSERT ON public.modules FOR EACH ROW EXECUTE FUNCTION public.auto_populate_tenant_id();
CREATE TRIGGER update_studio_conversations_updated_at BEFORE UPDATE ON public.studio_conversations FOR EACH ROW EXECUTE FUNCTION public.update_studio_conversations_updated_at();
CREATE TRIGGER trg_auto_tenant_products BEFORE INSERT ON public.products FOR EACH ROW EXECUTE FUNCTION public.auto_populate_tenant_id();
CREATE TRIGGER project_linked_enrollment_before_lead_write BEFORE INSERT OR UPDATE OF application_id, profile_id, enrollment_id, program_slug, email, stage, status ON public.crm_leads FOR EACH ROW EXECUTE FUNCTION public.project_linked_enrollment_before_lead_write();
CREATE TRIGGER trg_lesson_plans_updated_at BEFORE UPDATE ON public.curriculum_lesson_plans FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER media_assets_updated_at BEFORE UPDATE ON public.media_assets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.media_assets FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Public catalog rows may be read; all audit, CRM and Studio data is server-only.
CREATE POLICY qa_active_microcourse_providers ON public.microcourse_providers FOR SELECT TO anon, authenticated USING (active);
CREATE POLICY qa_active_microcourses ON public.microcourses FOR SELECT TO anon, authenticated USING (status='active' AND EXISTS (SELECT 1 FROM public.microcourse_providers p WHERE p.id=provider_id AND p.active));
CREATE POLICY qa_active_products ON public.products FOR SELECT TO anon, authenticated USING (is_active IS TRUE);
GRANT SELECT ON public.products TO anon,authenticated;
-- Existing QA authenticated sessions, not anonymous, can see eligible catalog rules.
GRANT SELECT ON public.completion_rules,public.credential_exam_domains,public.course_modules TO authenticated;
CREATE POLICY qa_read_completion_rules ON public.completion_rules FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY qa_read_exam_domains ON public.credential_exam_domains FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
CREATE POLICY qa_read_course_modules ON public.course_modules FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.courses c WHERE c.id=course_id AND c.status='published' AND c.is_active) OR rpc_private.is_admin());
CREATE POLICY qa_mfa_rules ON public.completion_rules AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT security_private.privileged_session_mfa_satisfied()));
CREATE POLICY qa_mfa_domains ON public.credential_exam_domains AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT security_private.privileged_session_mfa_satisfied()));
CREATE POLICY qa_mfa_modules ON public.course_modules AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT security_private.privileged_session_mfa_satisfied()));
-- No client table grants: admin audit and conversation routes use verified server clients.
-- Restore the public retail-only catalog without granting access to private
-- schemas or exposing a SECURITY DEFINER function to browser callers.
-- Both catalog tables already enforce active-course/provider RLS.

grant select (id, provider_id, slug, title, description, category,
  duration_hours, is_free, provider_enrollment_url, retail_price_cents,
  currency, status) on public.microcourses to anon, authenticated;
grant select (id, display_name, active)
  on public.microcourse_providers to anon, authenticated;

create or replace function public.get_public_microcourse_catalog()
returns table (
  id uuid, slug text, title text, description text, category text,
  duration_hours numeric, is_free boolean, provider_enrollment_url text,
  retail_price_cents integer, currency text, provider_display_name text
)
language sql stable security invoker
set search_path = ''
as $catalog$
  select m.id, m.slug, m.title, m.description, m.category,
    m.duration_hours, m.is_free, m.provider_enrollment_url,
    m.retail_price_cents, m.currency, p.display_name
  from public.microcourses m
  join public.microcourse_providers p on p.id = m.provider_id
  where m.status = 'active' and p.active
  order by m.category, m.title
$catalog$;

revoke all on function public.get_public_microcourse_catalog() from public, anon, authenticated;
grant execute on function public.get_public_microcourse_catalog() to anon, authenticated;

-- Fail closed if either exposed table has lost RLS or if internal
-- pricing/payment columns are readable by either browser role.
do $verify$
declare browser_role text;
begin
  if not (select relrowsecurity from pg_catalog.pg_class where oid='public.microcourses'::regclass)
     or not (select relrowsecurity from pg_catalog.pg_class where oid='public.microcourse_providers'::regclass) then
    raise exception 'Microcourse catalog requires row level security';
  end if;
  foreach browser_role in array array['anon','authenticated'] loop
    if has_column_privilege(browser_role,'public.microcourses','provider_cost_cents','SELECT')
      or has_column_privilege(browser_role,'public.microcourses','markup_bps','SELECT')
      or has_column_privilege(browser_role,'public.microcourses','metadata','SELECT')
      or has_column_privilege(browser_role,'public.microcourses','stripe_price_id','SELECT')
      or has_column_privilege(browser_role,'public.microcourse_providers','stripe_account_id','SELECT') then
      raise exception 'Microcourse internal fields are readable by %', browser_role;
    end if;
  end loop;
end
$verify$;

-- Exercise the exact RPC under each public API role before commit.
set local role anon;
select count(*) from public.get_public_microcourse_catalog();
reset role;
set local role authenticated;
select count(*) from public.get_public_microcourse_catalog();
reset role;


CREATE VIEW public.program_integrity WITH (security_invoker = true) AS
WITH curriculum_counts AS (
  SELECT program_id, count(*) AS total
  FROM public.curriculum_lessons
  WHERE status = 'published'
  GROUP BY program_id
), course_counts AS (
  SELECT c.program_id,
    count(*) AS courses,
    coalesce(sum(l.total), 0)::bigint AS lessons,
    coalesce(sum(m.total), 0)::bigint AS modules
  FROM public.courses c
  LEFT JOIN (
    SELECT course_id, count(*) AS total
    FROM public.course_lessons
    WHERE is_published IS TRUE
    GROUP BY course_id
  ) l ON l.course_id = c.id
  LEFT JOIN (
    SELECT course_id, count(*) AS total
    FROM public.course_modules
    GROUP BY course_id
  ) m ON m.course_id = c.id
  GROUP BY c.program_id
), legacy_module_counts AS (
  SELECT program_id, count(*) AS total
  FROM public.modules
  GROUP BY program_id
), enrollment_counts AS (
  SELECT program_id, count(*) AS total
  FROM public.program_enrollments
  WHERE status = 'active'
  GROUP BY program_id
), certificate_counts AS (
  SELECT program_id, count(*) AS total
  FROM public.program_completion_certificates
  GROUP BY program_id
), program_rules AS (
  SELECT DISTINCT entity_id AS program_id
  FROM public.completion_rules
  WHERE entity_type = 'program' AND is_active IS TRUE AND is_required IS TRUE
), job_ready_packages AS (
  -- These launch routes come from the Job Ready Indy learner catalog.
  SELECT * FROM (VALUES
    ('jri-badge-1-mindsets', 'mindsets'),
    ('jri-badge-2-self-management', 'self-management'),
    ('jri-badge-3-learning-strategies', 'learning-strategies'),
    ('jri-badge-4-social-skills', 'social-skills'),
    ('jri-badge-5-workplace-skills', 'workplace-skills'),
    ('jri-badge-6-launch-a-career', 'launch-a-career')
  ) AS mapping(program_slug, module_slug)
), evidence AS (
  SELECT p.id, p.slug, p.title, p.status, p.category, p.published, p.is_active, p.description,
    coalesce(curriculum.total, c.lessons, 0) AS total_lessons,
    coalesce(nullif(c.modules, 0), legacy.total, 0) AS total_modules,
    coalesce(e.total, 0) AS active_enrollments,
    coalesce(cert.total, 0) AS certificates_issued,
    coalesce(c.courses > 0, false) AS has_course_row,
    (rules.program_id IS NOT NULL) AS has_completion_rule,
    (p.delivery_model = 'scorm_external' AND jri.program_slug IS NOT NULL) IS TRUE AS uses_job_ready,
    EXISTS (
      SELECT 1 FROM public.scorm_packages pkg
      WHERE pkg.launch_url = '/lms/career/job-ready/' || jri.module_slug
        AND pkg.package_url = '/scorm/job-ready/' || jri.module_slug || '/package.zip'
        AND pkg.metadata @> '{"catalog":"job-ready-indy","learner_module":true}'::jsonb
        AND pkg.active IS TRUE AND pkg.status = 'published'
    ) AS has_job_ready_package
  FROM public.programs p
  LEFT JOIN curriculum_counts curriculum ON curriculum.program_id = p.id
  LEFT JOIN course_counts c ON c.program_id = p.id
  LEFT JOIN legacy_module_counts legacy ON legacy.program_id = p.id
  LEFT JOIN enrollment_counts e ON e.program_id = p.id
  LEFT JOIN certificate_counts cert ON cert.program_id = p.id
  LEFT JOIN program_rules rules ON rules.program_id = p.id
  LEFT JOIN job_ready_packages jri ON jri.program_slug = p.slug
  WHERE p.status IS DISTINCT FROM 'archived'
    AND p.archived_at IS NULL
    AND coalesce(p.title, '') NOT ILIKE '[QA%'
    AND coalesce(p.slug, '') NOT ILIKE 'qa-%'
), checks AS (
  SELECT evidence.*,
    array_remove(ARRAY[
      CASE WHEN NOT uses_job_ready AND total_lessons = 0 THEN 'no_lessons' END,
      CASE WHEN NOT uses_job_ready AND total_modules = 0 THEN 'no_modules' END,
      CASE WHEN NOT uses_job_ready AND NOT has_course_row THEN 'no_course_row' END,
      CASE WHEN NOT uses_job_ready AND NOT has_completion_rule THEN 'no_completion_rule' END,
      CASE WHEN uses_job_ready AND NOT has_job_ready_package THEN 'no_scorm_package' END,
      CASE WHEN nullif(btrim(title), '') IS NULL THEN 'no_title' END,
      CASE WHEN slug IS NULL OR slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN 'bad_slug' END,
      CASE WHEN nullif(btrim(category), '') IS NULL THEN 'no_category' END,
      CASE WHEN published IS NOT TRUE THEN 'not_published' END,
      CASE WHEN nullif(btrim(description), '') IS NULL THEN 'no_description' END
    ], NULL) AS failing_checks
  FROM evidence
)
SELECT id, slug, title, status, category, published, is_active,
  total_lessons, total_modules, active_enrollments, certificates_issued,
  has_course_row, has_completion_rule,
  round(100.0 * (1 - cardinality(failing_checks)::numeric /
    CASE WHEN uses_job_ready THEN 6 ELSE 9 END))::integer AS integrity_score,
  failing_checks
FROM checks;

COMMENT ON VIEW public.program_integrity IS
  'Scores applicable program readiness checks. Enrollment volume is informational. Job Ready Indy badges use the published SCORM catalog.';

REVOKE ALL ON public.program_integrity FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.program_integrity TO service_role;

DO $verify$
DECLARE
  rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['email_logs','staff_notifications','studio_conversations','follow_up_reminders','crm_leads','media_assets','program_integrity'] LOOP
    IF has_table_privilege('anon','public.'||rel,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('authenticated','public.'||rel,'SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'Private QA relation exposed: %',rel;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.qa_database_security_findings()) THEN
    RAISE EXCEPTION 'QA database security audit failed after schema repair';
  END IF;
END
$verify$;
SET LOCAL ROLE service_role;
SELECT count(*) FROM public.program_integrity;
RESET ROLE;
NOTIFY pgrst, 'reload schema';
COMMIT;
