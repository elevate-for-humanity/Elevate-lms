-- 20260820165439_enable_rls_on_service_only_reference_tables: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

alter table public._migrations enable row level security;
alter table public.apprenticeship_program_aliases enable row level security;
alter table public.apprenticeship_rti_requirements enable row level security;
alter table public.apprenticeship_standard_competencies enable row level security;
alter table public.apprenticeship_standard_versions enable row level security;
alter table public.apprenticeship_wage_milestones enable row level security;
alter table public.course_accreditation_metadata enable row level security;
alter table public.course_objectives enable row level security;
alter table public.lesson_competency_map enable row level security;
alter table public.lesson_objectives enable row level security;
alter table public.module_competencies enable row level security;
alter table public.module_objectives enable row level security;
alter table public.plans enable row level security;
