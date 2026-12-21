-- Isolated QA only. Schema for the partner training and payment delivery tests.
-- Empty tables only. Never import application rows, credentials or invoice data.
-- Retain production read restrictions and require a server identity for writes.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set local search_path=pg_catalog,public;
do $qa$
begin
  if to_regclass('private.qa_environment_identity') is null then
    raise exception 'QA_IDENTITY_REQUIRED';
  end if;
  if (select array_agg(project_ref) from private.qa_environment_identity)
      is distinct from array['isdgjcdabhxxozarmxta']::text[] then
    raise exception 'QA_WRONG_PROJECT';
  end if;
end;
$qa$;

-- Fail on unexpected existing objects. Never replace existing grants or rows.
create type public.partner_delivery_mode as enum ('api','link','hybrid');

create table public.program_external_courses (
  id uuid default gen_random_uuid() not null,
  program_id uuid not null,
  partner_name text not null,
  title text not null,
  external_url text not null,
  description text,
  duration_display text,
  credential_type text,
  credential_name text,
  enrollment_instructions text,
  opens_in_new_tab boolean default true not null,
  is_required boolean default true not null,
  sort_order integer default 0 not null,
  is_active boolean default true not null,
  manual_completion_enabled boolean default true not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  created_by uuid,
  competency_area text,
  stripe_product_id text,
  stripe_price_id text,
  cost_cents integer default 0 not null,
  payer_rule text default 'sponsored'::text not null,
  elevate_fee_cents integer default 0 not null,
  fee_label text default 'Elevate Program Support Fee'::text not null,
  support_included jsonb default '[]'::jsonb not null,
  provider_product_id text,
  provider_price_id text,
  constraint fk_program_external_courses_program FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE,
  constraint program_external_courses_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint program_external_courses_external_url_check CHECK ((external_url ~* '^https?://'::text)),
  constraint program_external_courses_payer_rule_check CHECK ((payer_rule = ANY (ARRAY['sponsored'::text, 'always_student'::text, 'always_elevate'::text]))),
  constraint program_external_courses_pkey PRIMARY KEY (id)
);
CREATE INDEX idx_pec_program_id ON public.program_external_courses USING btree (program_id);
CREATE INDEX idx_pec_sort ON public.program_external_courses USING btree (program_id, sort_order);
CREATE INDEX idx_pec_fee ON public.program_external_courses USING btree (elevate_fee_cents) WHERE (elevate_fee_cents > 0);
CREATE INDEX idx_fk_program_external_courses_e54746b38846 ON public.program_external_courses USING btree (created_by);
alter table public.program_external_courses enable row level security;
revoke all on table public.program_external_courses from public, anon, authenticated;
grant select, insert, update, delete on table public.program_external_courses to service_role;
grant select on table public.program_external_courses to authenticated;
create policy qa_read_1 on public.program_external_courses as PERMISSIVE for select to authenticated
  using (rpc_private.is_admin());
create policy qa_read_2 on public.program_external_courses as PERMISSIVE for select to authenticated
  using ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'org_admin'::text, 'staff'::text]))))));
create policy qa_read_3 on public.program_external_courses as PERMISSIVE for select to authenticated
  using ((is_active = true));
create policy qa_read_4 on public.program_external_courses as RESTRICTIVE for select to authenticated
  using (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

create table public.program_external_completions (
  id uuid default gen_random_uuid() not null,
  external_course_id uuid not null,
  user_id uuid not null,
  program_id uuid not null,
  completed_at timestamp with time zone default now() not null,
  marked_by uuid,
  notes text,
  proof_url text,
  constraint program_external_completions_external_course_id_fkey FOREIGN KEY (external_course_id) REFERENCES program_external_courses(id) ON DELETE CASCADE,
  constraint program_external_completions_external_course_id_user_id_key UNIQUE (external_course_id, user_id),
  constraint program_external_completions_marked_by_fkey FOREIGN KEY (marked_by) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint program_external_completions_pkey PRIMARY KEY (id),
  constraint program_external_completions_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE INDEX idx_pec_completions_user ON public.program_external_completions USING btree (user_id);
CREATE INDEX idx_pec_completions_program ON public.program_external_completions USING btree (program_id);
CREATE INDEX idx_fk_program_external_completions_92187bd9c211 ON public.program_external_completions USING btree (marked_by);
alter table public.program_external_completions enable row level security;
revoke all on table public.program_external_completions from public, anon, authenticated;
grant select, insert, update, delete on table public.program_external_completions to service_role;
grant select on table public.program_external_completions to authenticated;
create policy qa_read_1 on public.program_external_completions as PERMISSIVE for select to authenticated
  using (rpc_private.is_admin());
create policy qa_read_2 on public.program_external_completions as PERMISSIVE for select to authenticated
  using ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'org_admin'::text, 'staff'::text]))))));
create policy qa_read_3 on public.program_external_completions as PERMISSIVE for select to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)));
create policy qa_read_4 on public.program_external_completions as RESTRICTIVE for select to authenticated
  using (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

create table public.external_course_completions (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  external_course_id uuid not null,
  program_id uuid not null,
  completed_at timestamp with time zone default now() not null,
  created_at timestamp with time zone default now() not null,
  certificate_url text,
  stripe_session_id text,
  elevate_sponsored boolean default false not null,
  login_sent_at timestamp with time zone,
  login_instructions text,
  approved_at timestamp with time zone,
  approved_by uuid,
  rejection_reason text,
  provider_session_id text,
  constraint external_course_completions_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint external_course_completions_external_course_id_fkey FOREIGN KEY (external_course_id) REFERENCES program_external_courses(id) ON DELETE CASCADE,
  constraint external_course_completions_pkey PRIMARY KEY (id),
  constraint external_course_completions_program_id_fkey FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE,
  constraint external_course_completions_user_id_external_course_id_key UNIQUE (user_id, external_course_id),
  constraint external_course_completions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);
CREATE INDEX idx_ext_completions_user ON public.external_course_completions USING btree (user_id);
CREATE INDEX idx_ext_completions_program ON public.external_course_completions USING btree (program_id);
CREATE INDEX idx_ext_completions_pending_approval ON public.external_course_completions USING btree (program_id) WHERE ((approved_at IS NULL) AND (certificate_url IS NOT NULL));
CREATE INDEX idx_fk_external_course_completions_37e0b165c9b7 ON public.external_course_completions USING btree (approved_by);
CREATE INDEX idx_fk_external_course_completions_87af1e614073 ON public.external_course_completions USING btree (external_course_id);
alter table public.external_course_completions enable row level security;
revoke all on table public.external_course_completions from public, anon, authenticated;
grant select, insert, update, delete on table public.external_course_completions to service_role;
grant select on table public.external_course_completions to authenticated;
create policy qa_read_1 on public.external_course_completions as PERMISSIVE for select to authenticated
  using (rpc_private.is_admin());
create policy qa_read_2 on public.external_course_completions as PERMISSIVE for select to authenticated
  using ((( SELECT auth.uid() AS uid) = user_id));
create policy qa_read_3 on public.external_course_completions as RESTRICTIVE for select to authenticated
  using (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

create table public.external_course_access (
  id uuid default gen_random_uuid() not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  student_id uuid,
  application_id uuid,
  provider text not null,
  provider_user_id text,
  provider_course_id text,
  access_status text default 'pending'::text not null,
  login_email text,
  temp_password text,
  activation_url text,
  issued_at timestamp with time zone,
  notes text,
  constraint external_course_access_application_id_fkey FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE SET NULL,
  constraint external_course_access_pkey PRIMARY KEY (id),
  constraint external_course_access_student_id_fkey FOREIGN KEY (student_id) REFERENCES profiles(id) ON DELETE SET NULL
);
CREATE INDEX idx_eca_student ON public.external_course_access USING btree (student_id);
CREATE INDEX idx_eca_application ON public.external_course_access USING btree (application_id);
CREATE INDEX idx_eca_provider ON public.external_course_access USING btree (provider);
alter table public.external_course_access enable row level security;
revoke all on table public.external_course_access from public, anon, authenticated;
grant select, insert, update, delete on table public.external_course_access to service_role;
grant select (id, student_id, provider, provider_course_id, activation_url, access_status, issued_at, notes) on table public.external_course_access to authenticated;
create policy qa_read_1 on public.external_course_access as PERMISSIVE for select to authenticated
  using ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'staff'::text]))))));
create policy qa_read_2 on public.external_course_access as PERMISSIVE for select to authenticated
  using ((student_id = ( SELECT auth.uid() AS uid)));

create table public.external_modules (
  id uuid default gen_random_uuid() not null,
  course_id uuid,
  title text not null,
  description text,
  external_url text,
  provider text,
  duration_minutes integer,
  sort_order integer,
  is_required boolean default true,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  status text default 'active'::text,
  approval_status text default 'pending'::text,
  approved_at timestamp with time zone,
  approved_by uuid,
  rejected_at timestamp with time zone,
  rejected_by uuid,
  constraint external_modules_pkey PRIMARY KEY (id)
);
alter table public.external_modules enable row level security;
revoke all on table public.external_modules from public, anon, authenticated;
grant select, insert, update, delete on table public.external_modules to service_role;
grant select on table public.external_modules to authenticated;
create policy qa_read_1 on public.external_modules as PERMISSIVE for select to authenticated
  using (rpc_private.is_admin());
create policy qa_read_2 on public.external_modules as PERMISSIVE for select to authenticated
  using (true);
create policy qa_read_3 on public.external_modules as RESTRICTIVE for select to authenticated
  using (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

create table public.external_partner_modules (
  id uuid default gen_random_uuid() not null,
  course_id uuid not null,
  title text not null,
  partner_name text not null,
  partner_type text,
  delivery_mode partner_delivery_mode default 'link'::partner_delivery_mode not null,
  launch_url text not null,
  external_course_code text,
  description text,
  hours numeric,
  requires_proof boolean default true,
  is_required boolean default true,
  sort_order integer default 0,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  constraint external_partner_modules_course_id_fkey FOREIGN KEY (course_id) REFERENCES programs(id) ON DELETE CASCADE,
  constraint external_partner_modules_pkey PRIMARY KEY (id)
);
CREATE INDEX idx_external_modules_course ON public.external_partner_modules USING btree (course_id);
CREATE INDEX idx_external_modules_partner ON public.external_partner_modules USING btree (partner_type);
alter table public.external_partner_modules enable row level security;
revoke all on table public.external_partner_modules from public, anon, authenticated;
grant select, insert, update, delete on table public.external_partner_modules to service_role;
grant select on table public.external_partner_modules to authenticated;
create policy qa_read_1 on public.external_partner_modules as PERMISSIVE for select to authenticated
  using (rpc_private.is_admin());
create policy qa_read_2 on public.external_partner_modules as PERMISSIVE for select to authenticated
  using (true);
create policy qa_read_3 on public.external_partner_modules as RESTRICTIVE for select to authenticated
  using (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

create table public.billing_fulfillment_jobs (
  id uuid default gen_random_uuid() not null,
  billing_invoice_id uuid not null,
  fulfillment_type text not null,
  payload jsonb default '{}'::jsonb not null,
  status text default 'pending'::text not null,
  attempts integer default 0 not null,
  last_error text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint billing_fulfillment_jobs_billing_invoice_id_fkey FOREIGN KEY (billing_invoice_id) REFERENCES billing_invoices(id) ON DELETE CASCADE,
  constraint billing_fulfillment_jobs_billing_invoice_id_key UNIQUE (billing_invoice_id),
  constraint billing_fulfillment_jobs_pkey PRIMARY KEY (id),
  constraint billing_fulfillment_jobs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text])))
);
CREATE INDEX billing_fulfillment_jobs_pending_idx ON public.billing_fulfillment_jobs USING btree (status, created_at);
alter table public.billing_fulfillment_jobs enable row level security;
revoke all on table public.billing_fulfillment_jobs from public, anon, authenticated;
grant select, insert, update, delete on table public.billing_fulfillment_jobs to service_role;

create table public.school_invoice_orders (
  id uuid default gen_random_uuid() not null,
  billing_invoice_id uuid not null,
  enrollment_id uuid not null,
  program_holder_id uuid not null,
  program_id uuid not null,
  student_id uuid not null,
  retail_amount_cents integer not null,
  school_amount_cents integer not null,
  elevate_amount_cents integer not null,
  settlement_status text default 'awaiting_school_invoice'::text not null,
  school_invoice_reference text,
  school_payment_reference text,
  school_paid_at timestamp with time zone,
  registration_status text default 'pending'::text not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint school_invoice_orders_billing_invoice_id_fkey FOREIGN KEY (billing_invoice_id) REFERENCES billing_invoices(id),
  constraint school_invoice_orders_billing_invoice_id_key UNIQUE (billing_invoice_id),
  constraint school_invoice_orders_check CHECK ((retail_amount_cents = (school_amount_cents + elevate_amount_cents))),
  constraint school_invoice_orders_check1 CHECK ((school_amount_cents = elevate_amount_cents)),
  constraint school_invoice_orders_check2 CHECK (((settlement_status <> 'paid'::text) OR ((school_invoice_reference IS NOT NULL) AND (school_payment_reference IS NOT NULL) AND (school_paid_at IS NOT NULL)))),
  constraint school_invoice_orders_elevate_amount_cents_check CHECK ((elevate_amount_cents > 0)),
  constraint school_invoice_orders_enrollment_id_fkey FOREIGN KEY (enrollment_id) REFERENCES program_enrollments(id),
  constraint school_invoice_orders_enrollment_id_key UNIQUE (enrollment_id),
  constraint school_invoice_orders_pkey PRIMARY KEY (id),
  constraint school_invoice_orders_program_holder_id_fkey FOREIGN KEY (program_holder_id) REFERENCES program_holders(id),
  constraint school_invoice_orders_program_id_fkey FOREIGN KEY (program_id) REFERENCES programs(id),
  constraint school_invoice_orders_registration_status_check CHECK ((registration_status = ANY (ARRAY['pending'::text, 'submitted'::text, 'confirmed'::text]))),
  constraint school_invoice_orders_retail_amount_cents_check CHECK ((retail_amount_cents > 0)),
  constraint school_invoice_orders_school_amount_cents_check CHECK ((school_amount_cents > 0)),
  constraint school_invoice_orders_settlement_status_check CHECK ((settlement_status = ANY (ARRAY['awaiting_school_invoice'::text, 'invoice_received'::text, 'paid'::text, 'disputed'::text]))),
  constraint school_invoice_orders_student_id_fkey FOREIGN KEY (student_id) REFERENCES profiles(id)
);
CREATE INDEX orch_fk_40_school_invoice_orders ON public.school_invoice_orders USING btree (program_holder_id);
CREATE INDEX orch_fk_41_school_invoice_orders ON public.school_invoice_orders USING btree (program_id);
CREATE INDEX orch_fk_42_school_invoice_orders ON public.school_invoice_orders USING btree (student_id);
alter table public.school_invoice_orders enable row level security;
revoke all on table public.school_invoice_orders from public, anon, authenticated;
grant select, insert, update, delete on table public.school_invoice_orders to service_role;

commit;
