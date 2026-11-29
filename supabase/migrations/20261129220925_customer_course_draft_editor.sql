BEGIN;
DO $$ BEGIN
  IF to_regprocedure('public.save_customer_course_draft(uuid,uuid,uuid,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'Customer course draft function already exists; inspect before replacing';
  END IF;
END $$;

-- Narrow service-only authoring boundary. Public clients receive neither table
-- privileges nor a publication/approval RPC. Every item save locks its owning
-- course and compares the revision before changing any child records.
CREATE FUNCTION public.save_customer_course_draft(
  p_actor_id uuid, p_tenant_id uuid, p_organization_id uuid, p_command jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_action text := p_command->>'action';
  v_id uuid;
  v_course public.courses%ROWTYPE;
  v_item uuid;
  v_module uuid;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_actor_id IS NULL OR p_tenant_id IS NULL OR p_organization_id IS NULL THEN
    RAISE EXCEPTION 'Service identity required' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_organization_id AND tenant_id = p_tenant_id) OR
     NOT (EXISTS (SELECT 1 FROM public.tenant_members WHERE tenant_id = p_tenant_id AND user_id = p_actor_id AND status = 'active' AND tenant_role IN ('owner','admin')) OR
          (NOT EXISTS (SELECT 1 FROM public.tenant_members WHERE tenant_id = p_tenant_id AND user_id = p_actor_id) AND
           EXISTS (SELECT 1 FROM public.tenant_memberships WHERE tenant_id = p_tenant_id AND user_id = p_actor_id AND role IN ('owner','admin')))) THEN
    RAISE EXCEPTION 'Workspace author required' USING ERRCODE = '42501';
  END IF;
  IF v_action NOT IN ('create-course','save-course','save-module','save-lesson','submit-review') OR v_action IS NULL THEN
    RAISE EXCEPTION 'Unsupported draft action' USING ERRCODE = '22023';
  END IF;
  IF v_action <> 'submit-review' AND (length(btrim(coalesce(p_command->>'title',''))) NOT BETWEEN 1 AND 160) THEN
    RAISE EXCEPTION 'Title required' USING ERRCODE = '22023';
  END IF;
  IF v_action = 'create-course' THEN
    v_id := (p_command->>'id')::uuid;
    -- Idempotent create: a retry can return its existing identity, never overwrite it.
    INSERT INTO public.courses(id,slug,title,description,created_by,org_id,status,is_active,metadata)
      VALUES(v_id,'customer-' || v_id::text,btrim(p_command->>'title'),p_command->>'description',p_actor_id,p_organization_id,'draft',false,
        jsonb_build_object('customerCourseBuilder',true,'tenantId',p_tenant_id::text))
      ON CONFLICT (id) DO NOTHING;
  ELSE
    v_id := (p_command->>'courseId')::uuid;
  END IF;
  SELECT * INTO v_course FROM public.courses WHERE id = v_id FOR UPDATE;
  IF NOT FOUND OR v_course.created_by IS DISTINCT FROM p_actor_id OR v_course.org_id IS DISTINCT FROM p_organization_id OR
     NOT coalesce(v_course.metadata @> jsonb_build_object('customerCourseBuilder',true,'tenantId',p_tenant_id::text),false) THEN
    RAISE EXCEPTION 'Customer course not found' USING ERRCODE = '42501';
  END IF;
  IF v_action = 'create-course' THEN
    RETURN jsonb_build_object('courseId',v_id,'itemId',v_id,'version',v_course.version);
  END IF;
  IF v_course.status::text <> 'draft' OR v_course.review_status NOT IN ('draft','rejected') OR v_course.is_active OR v_course.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'Only unsubmitted drafts can be edited' USING ERRCODE = '22023';
  END IF;
  IF v_course.version IS DISTINCT FROM (p_command->>'version')::integer THEN
    RAISE EXCEPTION 'Draft revision changed' USING ERRCODE = '40001';
  END IF;
  v_item := v_id;
  IF v_action = 'save-course' THEN
    UPDATE public.courses SET title=btrim(p_command->>'title'),description=p_command->>'description' WHERE id=v_id;
  ELSIF v_action = 'save-module' THEN
    v_item := (p_command->>'id')::uuid;
    IF EXISTS(SELECT 1 FROM public.course_modules WHERE id=v_item AND (course_id <> v_id OR org_id IS DISTINCT FROM p_organization_id)) THEN
      RAISE EXCEPTION 'Module belongs to another course' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.course_modules(id,course_id,org_id,title,slug,order_index,is_published,is_draft)
      VALUES(v_item,v_id,p_organization_id,btrim(p_command->>'title'),'module-' || v_item::text,(p_command->>'orderIndex')::integer,false,true)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title,order_index=excluded.order_index,updated_at=v_now
        WHERE public.course_modules.course_id=v_id AND public.course_modules.org_id=p_organization_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Module ownership changed' USING ERRCODE = '42501'; END IF;
  ELSIF v_action = 'save-lesson' THEN
    v_item := (p_command->>'id')::uuid;
    v_module := (p_command->>'moduleId')::uuid;
    IF NOT EXISTS(SELECT 1 FROM public.course_modules WHERE id=v_module AND course_id=v_id AND org_id=p_organization_id) OR
       EXISTS(SELECT 1 FROM public.course_lessons WHERE id=v_item AND (course_id <> v_id OR org_id IS DISTINCT FROM p_organization_id)) THEN
      RAISE EXCEPTION 'Lesson or module belongs to another course' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.course_lessons(id,course_id,module_id,org_id,title,slug,order_index,content,learning_objectives,duration_minutes,status,is_published,approved,lesson_type)
      VALUES(v_item,v_id,v_module,p_organization_id,btrim(p_command->>'title'),'lesson-' || v_item::text,(p_command->>'orderIndex')::integer,
        jsonb_build_object('text',p_command->>'text'),p_command->'objectives',(p_command->>'durationMinutes')::integer,'draft',false,false,'lesson')
      ON CONFLICT(id) DO UPDATE SET module_id=excluded.module_id,title=excluded.title,order_index=excluded.order_index,
        content=excluded.content,learning_objectives=excluded.learning_objectives,duration_minutes=excluded.duration_minutes,
        approved=false,updated_at=v_now
        WHERE public.course_lessons.course_id=v_id AND public.course_lessons.org_id=p_organization_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lesson ownership changed' USING ERRCODE = '42501'; END IF;
  ELSIF v_action = 'submit-review' THEN
    IF NOT EXISTS(SELECT 1 FROM public.course_lessons WHERE course_id=v_id) OR
       EXISTS(SELECT 1 FROM public.course_modules m WHERE m.course_id=v_id AND NOT EXISTS(SELECT 1 FROM public.course_lessons l WHERE l.module_id=m.id AND l.course_id=v_id)) OR
       EXISTS(SELECT 1 FROM public.course_lessons WHERE course_id=v_id AND
         (length(btrim(coalesce(content->>'text','')))=0 OR jsonb_typeof(learning_objectives) IS DISTINCT FROM 'array' OR jsonb_array_length(learning_objectives)=0)) THEN
      RAISE EXCEPTION 'Complete lesson content and objectives before review' USING ERRCODE = '22023';
    END IF;
  END IF;
  UPDATE public.courses SET version=version+1,updated_at=v_now,
    review_status=CASE WHEN v_action='submit-review' THEN 'in_review' ELSE 'draft' END,
    submitted_for_review_at=CASE WHEN v_action='submit-review' THEN v_now ELSE NULL END,
    submitted_by=CASE WHEN v_action='submit-review' THEN p_actor_id ELSE NULL END,
    reviewed_at=NULL,reviewed_by=NULL,review_notes=NULL
    WHERE id=v_id;
  RETURN jsonb_build_object('courseId',v_id,'itemId',v_item,'version',v_course.version+1);
END;
$$;
REVOKE ALL ON FUNCTION public.save_customer_course_draft(uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_customer_course_draft(uuid,uuid,uuid,jsonb) TO service_role;
COMMIT;
