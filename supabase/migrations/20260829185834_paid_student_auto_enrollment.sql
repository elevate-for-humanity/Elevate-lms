-- 20260829185834_paid_student_auto_enrollment: record of the migration applied to production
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

create or replace function public.enforce_application_flow()
returns trigger
language plpgsql
set search_path to 'pg_catalog', 'public'
as $$
begin
  if old.status is null or old.status = '' then return new; end if;
  if old.status = new.status then return new; end if;

  if new.status = 'enrolled'
     and new.payment_status = 'paid'
     and new.user_id is not null
     and new.enrollment_id is not null then
    return new;
  end if;

  if (old.status = 'submitted'       and new.status in ('under_review','funding_review','pending_workone')) then return new; end if;
  if (old.status = 'under_review'    and new.status in ('approved','funding_review','rejected')) then return new; end if;
  if (old.status = 'funding_review'  and new.status in ('approved','under_review','rejected')) then return new; end if;
  if (old.status = 'pending_workone' and new.status in ('under_review','approved','rejected')) then return new; end if;
  if (old.status = 'approved'        and new.status in ('withdrawn','rejected','under_review')) then return new; end if;

  if (old.status = 'submitted'       and new.status = 'in_review') then return new; end if;
  if (old.status = 'in_review'       and new.status in ('approved','under_review','rejected')) then return new; end if;
  if (old.status = 'approved'        and new.status = 'ready_to_enroll') then return new; end if;
  if (old.status = 'ready_to_enroll' and new.status = 'enrolled') then return new; end if;

  if (old.status = 'in_review'       and new.status = 'under_review') then return new; end if;
  if (old.status = 'ready_to_enroll' and new.status = 'approved') then return new; end if;
  if (old.status = 'enrolled'        and new.status = 'approved') then return new; end if;

  if new.status in ('rejected','withdrawn') then return new; end if;
  if old.status in ('pending_workone','waitlisted') and new.status in ('under_review','in_review','rejected') then return new; end if;

  raise exception 'Invalid transition: % -> %. See enforce_application_flow trigger.', old.status, new.status;
end;
$$;
