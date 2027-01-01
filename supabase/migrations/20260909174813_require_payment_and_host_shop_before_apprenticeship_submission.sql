-- 20260909174813_require_payment_and_host_shop_before_apprenticeship_submission: record of the migration applied to production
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

alter table public.applications
  add column if not exists host_shop_contacted boolean not null default false,
  add column if not exists host_shop_contacted_at timestamptz,
  add column if not exists host_shop_inquiry_requested boolean not null default false;

comment on column public.applications.host_shop_contacted is
  'Applicant attests they contacted a nearby host shop before final submission.';
comment on column public.applications.host_shop_inquiry_requested is
  'Applicant requested placement help; application is routed to the waitlist instead of submitted.';

update public.applications
set payment_status = coalesce(payment_status, 'pending'),
    intake_stage = 'payment_and_host_shop_pending',
    next_step = 'Complete payment and contact a nearby Host Shop, or request a Host Shop inquiry to join the waiting list.',
    updated_at = now()
where reference_number = 'EFH-MTUD7G31'
  and funding_type = 'self_pay'
  and coalesce(payment_status, '') <> 'paid';

create or replace function public.guard_apprenticeship_submission_requirements()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  is_apprenticeship boolean;
  is_final_submission boolean;
begin
  is_apprenticeship :=
    coalesce(new.program_slug, new.pathway_slug, new.program_interest, '') ilike '%apprentice%';

  if not is_apprenticeship then
    return new;
  end if;

  if new.host_shop_inquiry_requested
     and new.assigned_shop_id is null
     and new.employer_sponsor_id is null then
    new.status := 'waitlisted';
    new.intake_stage := 'host_shop_waitlist';
    new.submitted_at := null;
    new.next_step := 'Host Shop inquiry received. Waiting for a nearby Host Shop match.';
    return new;
  end if;

  is_final_submission := coalesce(new.status, '') in
    ('submitted','under_review','in_review','funding_review','approved','ready_to_enroll','enrolled');

  if is_final_submission
     and new.funding_type = 'self_pay'
     and coalesce(new.payment_status, '') <> 'paid' then
    raise exception 'PAYMENT_REQUIRED_BEFORE_APPLICATION_SUBMISSION'
      using errcode = '23514';
  end if;

  if is_final_submission
     and new.assigned_shop_id is null
     and new.employer_sponsor_id is null
     and not coalesce(new.has_employer_sponsor, false)
     and not coalesce(new.host_shop_contacted, false) then
    raise exception 'HOST_SHOP_CONTACT_OR_INQUIRY_REQUIRED_BEFORE_APPLICATION_SUBMISSION'
      using errcode = '23514';
  end if;

  if new.host_shop_contacted and new.host_shop_contacted_at is null then
    new.host_shop_contacted_at := now();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_apprenticeship_submission_requirements on public.applications;
create trigger trg_guard_apprenticeship_submission_requirements
before insert or update of status, funding_type, payment_status, assigned_shop_id,
  employer_sponsor_id, has_employer_sponsor, host_shop_contacted, host_shop_inquiry_requested
on public.applications
for each row execute function public.guard_apprenticeship_submission_requirements();
