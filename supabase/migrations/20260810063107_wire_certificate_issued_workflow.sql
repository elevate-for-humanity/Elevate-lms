-- 20260810063107_wire_certificate_issued_workflow: record of the migration applied to production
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

do $$
declare
  v_workflow_id uuid;
begin
  select id into v_workflow_id from public.workflows where workflow_key='cert_issued' limit 1;
  if v_workflow_id is null then
    raise exception 'Certificate workflow not found';
  end if;

  delete from public.workflow_triggers where workflow_id=v_workflow_id and trigger_type='event';
  delete from public.workflow_steps where workflow_id=v_workflow_id;

  insert into public.workflow_triggers(workflow_id,trigger_type,event_filter,enabled)
  values (v_workflow_id,'event',jsonb_build_object('event_type','certificate.issued','subject_type','certificate'),true);

  insert into public.workflow_steps(workflow_id,step_order,action_type,action_config,is_condition,enabled)
  values (
    v_workflow_id,
    1,
    'send_email',
    jsonb_build_object(
      'to','{{student_email}}',
      'subject','Your Elevate certificate is ready',
      'html','<h2>Congratulations {{student_name}}</h2><p>Your certificate for <strong>{{course_title}}</strong> has been issued.</p><p>Certificate number: <strong>{{certificate_number}}</strong></p><p><a href="{{verification_url}}">Verify your certificate</a></p>'
    ),
    false,
    true
  );
end $$;
