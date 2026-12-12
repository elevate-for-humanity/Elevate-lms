-- Elizabeth, 2026-12-12: "Cdl and cna have they own courses."
-- CNA Training (Evening) and CDL Training existed only in
-- training_courses/training_lessons (published, program_id set), absent from
-- canonical courses/course_lessons, so the learner resolver and holder
-- syllabus saw nothing and program_courses pointed at deleted course ids.
-- This migration wires them into the canonical tables idempotently; it was
-- first applied to production as a guarded transaction on 2026-12-12 and
-- re-running it is a no-op (conflict/not-exists guards throughout, existing
-- lesson ids, videos, and later premium-build content are never overwritten).
insert into public.courses (id, program_id, slug, title, description, short_description, status, is_active, published_at, generation_status, generation_progress, review_status, total_lessons, duration_hours, course_code, passing_score, metadata)
select tc.id, tc.program_id, tc.slug, tc.title, tc.description, tc.summary, 'published', true, coalesce(tc.published_at, now()), 'completed', 100, 'approved', 10, tc.duration_hours, tc.course_code, tc.passing_score, jsonb_build_object('source','training_courses','wired','2026-12-12 Elizabeth: CDL and CNA have their own courses')
from public.training_courses tc where tc.slug in ('cna-training-evening','cdl-training')
on conflict (id) do nothing;
insert into public.course_modules (id, course_id, title, description, order_index, slug, is_published, is_draft)
select tl.id, tl.course_id::uuid, tl.title, tl.description, tl.lesson_number, regexp_replace(lower(tl.title),'[^a-z0-9]+','-','g'), true, false
from public.training_lessons tl where tl.course_id in ('5b713e8c-5f68-45f0-97ab-748dcfbe4ce6','ab90876f-3955-4ea9-9dc6-5c10f0037faa')
on conflict (id) do nothing;
insert into public.course_lessons (id, course_id, module_id, slug, title, content, rendered_html, lesson_type, order_index, is_required, video_url, status, is_published, duration_minutes, generation_status, approved, learning_objectives, published_at)
select gen_random_uuid(), tl.course_id::uuid, tl.id, regexp_replace(lower(tl.title),'[^a-z0-9]+','-','g'), tl.title,
 jsonb_build_object('text', tl.content, 'topics', coalesce(to_jsonb(tl.topics),'[]'::jsonb), 'source','training_lessons'),
 '<p>'||replace(replace(replace(coalesce(tl.content,''),'&','&amp;'),'<','&lt;'),'>','&gt;')||'</p>',
 'lesson', tl.lesson_number, true, tl.video_url, 'published', true, tl.duration_minutes, 'completed', true,
 coalesce(to_jsonb(tl.topics),'[]'::jsonb), now()
from public.training_lessons tl where tl.course_id in ('5b713e8c-5f68-45f0-97ab-748dcfbe4ce6','ab90876f-3955-4ea9-9dc6-5c10f0037faa')
and not exists (select 1 from public.course_lessons cl where cl.module_id = tl.id);
update public.program_courses pc set course_id = tc.id from public.training_courses tc
where tc.program_id = pc.program_id and tc.slug in ('cna-training-evening','cdl-training')
and not exists (select 1 from public.courses c where c.id = pc.course_id)
and not exists (select 1 from public.program_courses pc2 where pc2.program_id=pc.program_id and pc2.course_id=tc.id);
delete from public.program_courses pc
using public.training_courses tc
where tc.program_id = pc.program_id and tc.slug in ('cna-training-evening','cdl-training')
and not exists (select 1 from public.courses c where c.id = pc.course_id)
and exists (select 1 from public.program_courses pc2 where pc2.program_id=pc.program_id and pc2.course_id=tc.id);
update public.training_courses set canonical_course_id = id where slug in ('cna-training-evening','cdl-training') and canonical_course_id is distinct from id;
