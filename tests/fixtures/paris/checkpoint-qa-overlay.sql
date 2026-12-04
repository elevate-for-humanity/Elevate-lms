-- Synthetic extension only after all eight existing admissions passed; no policy or grants altered.
alter table public.studio_runs add status text, add result jsonb, add failure jsonb,
  add active_step_id uuid, add started_at timestamptz, add completed_at timestamptz, add updated_at timestamptz;
alter table public.studio_run_steps add run_id uuid, add ordinal int, add required bool,
  add name text, add status text, add input jsonb, add output jsonb not null default '{}',
  add evidence jsonb not null default '[]', add error jsonb, add started_at timestamptz,
  add completed_at timestamptz, add updated_at timestamptz;
alter table public.studio_run_step_dependencies add step_id uuid, add depends_on_step_id uuid;
alter table public.studio_run_events alter id set default gen_random_uuid(),
  add run_id uuid, add step_id uuid, add event_type text, add level text, add message text, add payload jsonb;
alter table public.ai_tasks add studio_run_id uuid, add studio_run_step_id uuid, add status text,
  add attempts integer, add updated_at timestamptz, add started_at timestamptz, add result_json jsonb,
  add user_id uuid, add tenant_id uuid, add correlation_id text;
alter table public.ai_memory add id uuid default gen_random_uuid(), add value text;
