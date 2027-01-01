-- 20260818222829_host_shop_auto_approval_publication_and_rapids_queue: record of the migration applied to production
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

alter table public.partners add column if not exists public_slug text;
alter table public.partners add column if not exists flyer_url text;
alter table public.partners add column if not exists public_profile_published_at timestamptz;
alter table public.partners add column if not exists verification_status text not null default 'pending';
alter table public.partners add column if not exists verification_details jsonb not null default '{}'::jsonb;

create unique index if not exists partners_public_slug_unique on public.partners(public_slug) where public_slug is not null;

create table if not exists public.rapids_action_queue (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('host_shop','apprentice')),
  entity_id uuid not null,
  action_type text not null,
  status text not null default 'pending' check (status in ('pending','submitted','completed','blocked')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  unique(entity_type, entity_id, action_type)
);

alter table public.rapids_action_queue enable row level security;

create or replace function public.enqueue_approved_host_shop_for_rapids()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.approval_status = 'approved' and coalesce(old.approval_status,'') <> 'approved' then
    insert into public.rapids_action_queue(entity_type, entity_id, action_type, payload)
    values (
      'host_shop',
      new.id,
      'register_employer_worksite',
      jsonb_build_object(
        'partner_id', new.id,
        'name', coalesce(new.dba,new.shop_name,new.name),
        'legal_name', new.legal_name,
        'programs', coalesce(new.programs,'[]'::jsonb),
        'state', new.state,
        'license_number', new.license_number
      )
    )
    on conflict (entity_type, entity_id, action_type) do update
      set payload = excluded.payload, status = 'pending', updated_at = now();

    insert into public.staff_notifications(type,title,message,severity,metadata)
    values(
      'host_shop_auto_approved',
      'Host Shop auto-approved',
      coalesce(new.dba,new.shop_name,new.name) || ' passed Host Shop verification and was auto-approved. RAPIDS employer/worksite setup is pending.',
      'info',
      jsonb_build_object('partner_id',new.id,'public_slug',new.public_slug,'rapids_action','register_employer_worksite')
    );
  end if;
  return new;
end;
$$;

revoke all on function public.enqueue_approved_host_shop_for_rapids() from public, anon, authenticated;

drop trigger if exists trg_enqueue_approved_host_shop_for_rapids on public.partners;
create trigger trg_enqueue_approved_host_shop_for_rapids
after update of approval_status on public.partners
for each row execute function public.enqueue_approved_host_shop_for_rapids();

create or replace function public.enqueue_active_apprentice_for_rapids()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.program_slug = 'barber-apprenticeship'
     and new.status = 'active'
     and (tg_op = 'INSERT' or coalesce(old.status,'') <> 'active') then
    insert into public.rapids_action_queue(entity_type, entity_id, action_type, payload)
    values(
      'apprentice',
      new.id,
      'register_apprentice',
      jsonb_build_object(
        'enrollment_id',new.id,
        'student_id',coalesce(new.user_id,new.student_id),
        'program_slug',new.program_slug,
        'full_name',new.full_name,
        'email',new.email,
        'host_shop_id',new.host_shop_id
      )
    )
    on conflict (entity_type, entity_id, action_type) do update
      set payload = excluded.payload, status = 'pending', updated_at = now();

    insert into public.staff_notifications(type,title,message,severity,metadata)
    values(
      'apprentice_ready_for_rapids',
      'Apprentice ready for RAPIDS',
      coalesce(new.full_name,new.email,'Barber apprentice') || ' is active and ready for RAPIDS registration.',
      'info',
      jsonb_build_object('enrollment_id',new.id,'student_id',coalesce(new.user_id,new.student_id),'rapids_action','register_apprentice')
    );
  end if;
  return new;
end;
$$;

revoke all on function public.enqueue_active_apprentice_for_rapids() from public, anon, authenticated;

drop trigger if exists trg_enqueue_active_apprentice_for_rapids on public.program_enrollments;
create trigger trg_enqueue_active_apprentice_for_rapids
after insert or update of status on public.program_enrollments
for each row execute function public.enqueue_active_apprentice_for_rapids();

create or replace view public.public_host_shops as
select id,
       public_slug,
       coalesce(dba,shop_name,name) as display_name,
       description,
       logo_url,
       flyer_url,
       website_url,
       website,
       phone,
       address_line1,
       address_line2,
       city,
       state,
       zip,
       programs,
       featured,
       display_order,
       public_profile_published_at
from public.partners
where approval_status = 'approved'
  and status = 'active'
  and coalesce(is_active,true) = true
  and verification_status = 'verified'
  and public_slug is not null;
