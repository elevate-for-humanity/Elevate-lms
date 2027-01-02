-- Replay guard (2027-01-02): this file re-states the cert_issued wiring
-- already applied to production by its earlier twin
-- 20260810063107_wire_certificate_issued_workflow.sql. Re-executing the
-- original block against the production-shaped database fails with
-- P0001: workflow_runs.trigger_id references workflow_triggers
-- ON DELETE SET NULL, so deleting the event trigger updates every run
-- that references it, and terminal-status runs are immutable
-- (workflow_runs_terminal_immutable). The block now runs only when the
-- wiring is not already in its end state (the certificate.issued event
-- trigger and the send_email step both present); where it runs, the
-- original statements execute unchanged.

do $$
declare
  v_workflow_id uuid;
begin
  select id into v_workflow_id from public.workflows where workflow_key='cert_issued' limit 1;
  if v_workflow_id is null then
    raise exception 'Certificate workflow not found';
  end if;

  if exists (
    select 1 from public.workflow_triggers
    where workflow_id = v_workflow_id
      and trigger_type = 'event'
      and event_filter = jsonb_build_object('event_type','certificate.issued','subject_type','certificate')
  ) and exists (
    select 1 from public.workflow_steps
    where workflow_id = v_workflow_id
      and step_order = 1
      and action_type = 'send_email'
  ) then
    return;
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
