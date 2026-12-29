-- 20261221161650_reconcile_verified_hvac_graduate_dashboard: record of the migration applied to production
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

set local lock_timeout='3s';
create function private.reconcile_graduate_hvac_tracker(target uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare stamp timestamptz;
begin
 if target is null then return false; end if;
 select ev.submitted into stamp from (select p.id uid,e.id eid,e.documents_submitted_at submitted
from public.profiles p join public.onboarding_progress o on o.user_id=p.id
join public.program_enrollments e on e.user_id=p.id join public.programs g on g.id=e.program_id
where p.role='student' and g.slug='hvac-technician' and e.status='completed' and e.enrollment_state='completed' and e.revoked_at is null and e.transfer_hours=0 and e.documents_submitted_at is not null and e.orientation_completed_at is not null
and p.orientation_completed and p.email is not null and p.phone is not null and p.full_name is not null
and o.role='student' and not o.documents_uploaded and o.step='documents' and o.status='in_progress' and not o.is_complete and not o.completed
and o.profile_completed and o.profile_completed_at is not null and o.agreements_completed and o.agreements_completed_at is not null and o.handbook_acknowledged and o.handbook_acknowledged_at is not null and o.orientation_completed and o.orientation_completed_at is not null
and not exists (select 1 from public.program_enrollments x where p.id in(x.user_id,x.student_id) and x.id<>e.id)
and not exists (select 1 from public.enrollment_requirements r where r.enrollment_id=e.id and r.status is distinct from 'verified')
and (select count(distinct r.requirement_type) from public.enrollment_requirements r where r.enrollment_id=e.id and r.requirement_type in ('identity','government_id','proof_of_address','proof_of_age','high_school_diploma','social_security_card'))=6
and (select count(distinct d.document_type) from public.documents d where d.user_id=p.id and (d.enrollment_id is null or d.enrollment_id=e.id) and d.reviewed_at is not null and d.status='approved' and d.verification_status='verified' and d.document_type in ('government_id','proof_of_address','proof_of_age','high_school_diploma','social_security_card'))=5
and (select count(distinct a.agreement_type) from public.license_agreement_acceptances a where a.user_id=p.id and a.accepted_at is not null and a.agreement_type in ('enrollment','handbook','data_sharing','mou'))=4) ev where ev.uid=target;
 if not found then return false; end if;
 -- Reconcile the graduate dashboard only. No admission, signature or enrollment writes.
 update public.onboarding_progress set is_complete=true,completed=true,status='completed',step='complete',current_step=5,completed_at=coalesce(completed_at,now())
 where user_id=target and not is_complete and step='documents' and status='in_progress' and not documents_uploaded;
 if not found then return false; end if;
 update public.onboarding_progress set documents_uploaded=true,documents_uploaded_at=coalesce(documents_uploaded_at,stamp) where user_id=target and is_complete and completed;
 update public.profiles set onboarding_completed=true,onboarding_completed_at=coalesce(onboarding_completed_at,now()),documents_submitted_at=coalesce(documents_submitted_at,stamp) where id=target;
 return true;
end; $$;
revoke all on function private.reconcile_graduate_hvac_tracker(uuid) from public,anon,authenticated;
create function private.sync_graduate_hvac_tracker() returns trigger language plpgsql security definer set search_path='' as $$
declare learner uuid;
begin
 if tg_table_name='enrollment_requirements' then
 select user_id into learner from public.program_enrollments where id=new.enrollment_id and status='completed' and enrollment_state='completed';
 else learner:=new.user_id;
 end if;
 if learner is not null then perform private.reconcile_graduate_hvac_tracker(learner); end if;
 return new;
end; $$;
revoke all on function private.sync_graduate_hvac_tracker() from public,anon,authenticated;
create trigger sync_hvac_graduate_tracker after insert or update of status,enrollment_state,documents_submitted_at,orientation_completed_at on public.program_enrollments for each row when(new.status='completed' and new.enrollment_state='completed') execute function private.sync_graduate_hvac_tracker();
create trigger sync_hvac_graduate_requirements after insert or update of status on public.enrollment_requirements for each row when(new.status='verified') execute function private.sync_graduate_hvac_tracker();
create trigger sync_hvac_graduate_documents after insert or update of status,verification_status,reviewed_at on public.documents for each row when(new.status='approved' and new.verification_status='verified' and new.reviewed_at is not null) execute function private.sync_graduate_hvac_tracker();
do $test$ declare learner uuid; begin
 for learner in select uid from (select p.id uid,e.id eid,e.documents_submitted_at submitted
from public.profiles p join public.onboarding_progress o on o.user_id=p.id
join public.program_enrollments e on e.user_id=p.id join public.programs g on g.id=e.program_id
where p.role='student' and g.slug='hvac-technician' and e.status='completed' and e.enrollment_state='completed' and e.revoked_at is null and e.transfer_hours=0 and e.documents_submitted_at is not null and e.orientation_completed_at is not null
and p.orientation_completed and p.email is not null and p.phone is not null and p.full_name is not null
and o.role='student' and not o.documents_uploaded and o.step='documents' and o.status='in_progress' and not o.is_complete and not o.completed
and o.profile_completed and o.profile_completed_at is not null and o.agreements_completed and o.agreements_completed_at is not null and o.handbook_acknowledged and o.handbook_acknowledged_at is not null and o.orientation_completed and o.orientation_completed_at is not null
and not exists (select 1 from public.program_enrollments x where p.id in(x.user_id,x.student_id) and x.id<>e.id)
and not exists (select 1 from public.enrollment_requirements r where r.enrollment_id=e.id and r.status is distinct from 'verified')
and (select count(distinct r.requirement_type) from public.enrollment_requirements r where r.enrollment_id=e.id and r.requirement_type in ('identity','government_id','proof_of_address','proof_of_age','high_school_diploma','social_security_card'))=6
and (select count(distinct d.document_type) from public.documents d where d.user_id=p.id and (d.enrollment_id is null or d.enrollment_id=e.id) and d.reviewed_at is not null and d.status='approved' and d.verification_status='verified' and d.document_type in ('government_id','proof_of_address','proof_of_age','high_school_diploma','social_security_card'))=5
and (select count(distinct a.agreement_type) from public.license_agreement_acceptances a where a.user_id=p.id and a.accepted_at is not null and a.agreement_type in ('enrollment','handbook','data_sharing','mou'))=4) e loop
 if not private.reconcile_graduate_hvac_tracker(learner) or private.reconcile_graduate_hvac_tracker(learner) then raise exception 'Graduate reconciliation failed'; end if;
 end loop;
end; $test$;
