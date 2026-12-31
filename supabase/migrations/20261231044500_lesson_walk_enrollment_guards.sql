-- Lesson-player walk fixes (2026-12-31): module unlock rules + RAPIDS trigger guard.
--
-- 1) Module unlock rules whose required checkpoint lesson lives in the SAME
--    module can never be satisfied (the module is locked until its own final
--    checkpoint is passed), which locked whole courses to new learners —
--    verified live on Business & Entrepreneurship (all 5 modules), EPA 608
--    (final module) and Welding Foundations (final module). Shift each such
--    rule to the PREVIOUS module's checkpoint (the gate the rule structure
--    intends: previous module completed + its checkpoint passed >= minimum);
--    a first module's self-referential checkpoint is cleared. Guarded on the
--    self-referential condition, so re-running is a no-op. The same
--    correction was applied to production data during the walk and verified:
--    zero self-referential rules remain.
update public.module_completion_rules r
set required_checkpoint_lesson_id = prev.required_checkpoint_lesson_id
-- PostgreSQL exposes the UPDATE target to WHERE, outside the FROM join.
from public.module_completion_rules prev, public.course_lessons cl
where cl.id = r.required_checkpoint_lesson_id
  and cl.module_id = r.module_id
  and prev.course_id = r.course_id
  and prev.module_id = r.required_previous_module_id;

update public.module_completion_rules r
set required_checkpoint_lesson_id = null
from public.course_lessons cl
where cl.id = r.required_checkpoint_lesson_id
  and cl.module_id = r.module_id
  and r.required_previous_module_id is null;

-- 2) enqueue_active_apprentice_for_rapids: a NULL program_slug made the
--    guard `new.program_slug not in (...)` evaluate to NULL, so execution
--    fell through to `case new.program_slug` with no matching WHEN and the
--    enrollment insert died with SQLSTATE 20000 (case not found). Treat a
--    NULL slug as "not an apprenticeship program" and return early, like
--    every other non-apprenticeship slug. Function body otherwise identical
--    to the production definition.

CREATE OR REPLACE FUNCTION public.enqueue_active_apprentice_for_rapids()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  occupation_code text;
  queue_status text := 'pending';
  display_occupation text;
begin
  -- Disposable QA fixtures never generate live staff alerts or RAPIDS
  -- queue rows (Blocker A, 2026-11-26). Fixture enrollments are marked
  -- at insert: source/funding_source 'qa-e2e' and @qa.invalid emails.
  if new.source = 'qa-e2e' or new.funding_source = 'qa-e2e'
     or new.email like '%@qa.invalid' then
    return new;
  end if;
  if new.program_slug is null or new.program_slug not in (
    'barber-apprenticeship',
    'cosmetology-apprenticeship',
    'esthetician-apprenticeship',
    'nail-technician-apprenticeship'
  ) or new.status <> 'active' or (tg_op = 'UPDATE' and coalesce(old.status,'') = 'active') then
    return new;
  end if;

  case new.program_slug
    when 'barber-apprenticeship' then occupation_code := '0030CB'; display_occupation := 'Barber';
    when 'esthetician-apprenticeship' then occupation_code := '2089CB'; display_occupation := 'Esthetician';
    when 'nail-technician-apprenticeship' then occupation_code := '2090CB'; display_occupation := 'Manicurist';
    when 'cosmetology-apprenticeship' then
      -- The repository contains operational cosmetology materials but its
      -- canonical approved Appendix A version is not loaded. Queue the record
      -- without inventing a registered occupation code.
      occupation_code := null;
      display_occupation := 'Cosmetologist';
      queue_status := 'blocked';
  end case;

  insert into public.rapids_action_queue(entity_type,entity_id,action_type,status,payload)
  values(
    'apprentice',new.id,'register_apprentice',queue_status,
    jsonb_build_object(
      'enrollment_id',new.id,
      'student_id',coalesce(new.user_id,new.student_id),
      'program_slug',new.program_slug,
      'occupation_title',display_occupation,
      'occupation_code',occupation_code,
      'full_name',new.full_name,
      'email',new.email,
      'host_shop_id',new.host_shop_id,
      'blocked_reason',case when occupation_code is null then 'APPROVED_APPENDIX_A_VERSION_REQUIRED' else null end
    )
  )
  on conflict(entity_type,entity_id,action_type) do update
    set payload=excluded.payload,status=excluded.status,updated_at=now(),completed_at=null;

  insert into public.staff_notifications(type,title,message,severity,metadata)
  values(
    'apprentice_ready_for_rapids',
    case when queue_status='pending' then 'Apprentice ready for RAPIDS' else 'RAPIDS registration needs standard configuration' end,
    coalesce(new.full_name,new.email,display_occupation || ' apprentice') ||
      case when queue_status='pending' then ' is active and queued for RAPIDS registration.' else ' is queued but blocked until the approved Appendix A occupation version is loaded.' end,
    case when queue_status='pending' then 'info' else 'warning' end,
    jsonb_build_object('enrollment_id',new.id,'student_id',coalesce(new.user_id,new.student_id),'program_slug',new.program_slug,'occupation_code',occupation_code,'rapids_action','register_apprentice','queue_status',queue_status)
  );
  return new;
end;
$function$
