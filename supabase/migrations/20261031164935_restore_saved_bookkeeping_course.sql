-- 20261031164935_restore_saved_bookkeeping_course: record of the migration applied to production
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

-- Manual restoration of existing instruction. No generator or builder is invoked.
-- Preserve lesson IDs, quiz answers, legacy rows, and their publication state.
DO $$
DECLARE source_id uuid; module_number integer; module_name text; module_key uuid;
BEGIN
  SELECT id INTO source_id FROM training_courses WHERE slug = 'bookkeeping-quickbooks';
  IF source_id IS NULL THEN RAISE EXCEPTION 'Saved Bookkeeping source missing'; END IF;
  IF (SELECT count(*) FROM training_lessons WHERE course_id=source_id) <> 63 THEN
    RAISE EXCEPTION 'Expected 63 saved Bookkeeping lessons; review source changes';
  END IF;
  INSERT INTO courses (id,legacy_course_id,program_id,slug,title,description,status,is_active,published_at,duration_hours,passing_score,total_lessons,metadata)
  SELECT id,id,program_id,slug,title,description,'published',is_active,published_at,duration_hours,passing_score,63,
    jsonb_build_object('manualRestoration',jsonb_build_object('source','training_courses/training_lessons','restoredAt',now(),'courseBuilderUsed',false,'mediaReview','pending','learnerPlayback','pending'))
  FROM training_courses WHERE id=source_id
  ON CONFLICT (id) DO NOTHING;
  FOR module_number,module_name IN SELECT * FROM (VALUES
    (0,'Getting Started'),(1,'Orientation and Bookkeeping Foundations'),
    (2,'QuickBooks Online Administration'),(3,'Sales and Money In'),
    (4,'Vendors and Money Out'),(5,'Bank Accounts and Transaction Rules'),
    (6,'Reports and Monthly Close'),(7,'Payroll and Tax Compliance'),
    (8,'Excel for Bookkeeping'),(9,'Exam Preparation and Career Readiness')) AS m(n,title)
  LOOP
    INSERT INTO course_modules(course_id,title,slug,order_index,is_published,is_draft,metadata)
    VALUES(source_id,module_name,'saved-module-'||module_number,module_number,true,false,
      jsonb_build_object('manualRestoration',true,'legacyOrderGroup',module_number))
    ON CONFLICT DO NOTHING;
    SELECT id INTO STRICT module_key FROM course_modules
      WHERE course_id=source_id AND slug='saved-module-'||module_number;
    INSERT INTO course_lessons(id,course_id,module_id,slug,title,order_index,content,rendered_html,
      lesson_type,video_url,duration_minutes,passing_score,quiz_questions,is_published,status,
      generation_status,content_json,media_origin)
    SELECT id,course_id,module_key,'saved-lesson-'||order_index,title,order_index,
      to_jsonb(btrim(replace(replace(regexp_replace(content,'^```html|```$','','g'),chr(92)||'n',chr(10)),chr(92)||'"','"'))),
      btrim(replace(replace(regexp_replace(content,'^```html|```$','','g'),chr(92)||'n',chr(10)),chr(92)||'"','"')),
      (CASE WHEN lesson_type='quiz' THEN 'quiz' ELSE 'lesson' END)::lesson_type,
      video_url,duration_minutes,passing_score,quiz_questions,is_published,
      CASE WHEN is_published THEN 'published' ELSE 'draft' END,'content_hydrated',
      jsonb_build_object('manualRestoration',jsonb_build_object('source','training_lessons','sourceId',id,
        'originalContent',content,'originalLessonType',lesson_type,'restoredAt',now(),
        'courseBuilderUsed',false,'mediaReview','pending','learnerPlayback','pending')),
      CASE WHEN video_url IS NULL THEN 'none' ELSE 'uploaded' END
    FROM training_lessons WHERE course_id=source_id AND order_index/100=module_number
    ON CONFLICT (id) DO NOTHING;
  END LOOP;
  IF (SELECT count(*) FROM course_lessons WHERE course_id=source_id) <> 63 THEN
    RAISE EXCEPTION 'Canonical restoration incomplete';
  END IF;
END $$;
