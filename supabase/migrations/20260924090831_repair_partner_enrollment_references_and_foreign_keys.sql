-- 20260924090831_repair_partner_enrollment_references_and_foreign_keys: record of the migration applied to production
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

update public.partner_course_enrollments set partner_course_id='8fb61c0d-114c-4980-99e7-c35565cf9551' where id='b21ba912-f32e-4f8b-95a8-d75401d75579';
update public.partner_course_enrollments set partner_course_id='31dbdcd1-c1ae-461a-9a17-25079b6b6d0f' where id='f3321134-f8ff-4445-9ec5-c55dce018fe1';
update public.partner_course_enrollments set partner_course_id='f1fcee0c-c2f6-4370-bc99-5f280f6906f2' where id='49d75c90-e75f-4533-b787-db68f38d4457';
update public.partner_course_enrollments set partner_course_id='ab304238-9e17-4eb6-9924-3dde793e96a3' where id='f3a2c354-dd31-4d65-8b16-40d30e55fe69';
delete from public.partner_course_enrollments where id in ('c6e637a6-c5d1-445b-ba5e-ef2788a117b3','8b802a25-5080-47f7-81e3-06d06eda448a');

alter table public.partner_course_enrollments
 add constraint partner_course_enrollments_user_id_profiles_fkey foreign key (user_id) references public.profiles(id) on delete cascade,
 add constraint partner_course_enrollments_partner_course_id_fkey foreign key (partner_course_id) references public.partner_lms_courses(id) on delete restrict;
