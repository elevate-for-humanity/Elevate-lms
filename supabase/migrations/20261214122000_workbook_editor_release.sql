-- The editor needs a stable ID before it can attach licensed media. A reservation
-- stays private until the canonical release transaction has the matching evidence.
set local lock_timeout = '3s';

alter table public.course_lessons
  drop constraint if exists course_lessons_status_check,
  add constraint course_lessons_status_check
    check (status in ('draft', 'in_production', 'published', 'archived')),
  drop constraint if exists course_lessons_editor_private,
  add constraint course_lessons_editor_private
    check (status <> 'in_production' or is_published is false);

-- Keep the existing source validation and video job ownership intact. Accept
-- both old worker input and the editor state during the rolling deployment.
do $guard$
declare
  original text := pg_get_functiondef('public.attach_credential_lesson_primary_media_job()'::regprocedure);
  old_test text := 'new.status <> ''draft'' or new.is_published or new.approved';
  new_test text := 'new.status not in (''draft'', ''in_production'') or new.is_published or new.approved';
begin
  if position(old_test in original) > 0 then
    execute replace(original, old_test, new_test);
  elsif position(new_test in original) = 0 then
    raise exception 'Unknown credential reservation guard';
  end if;
end
$guard$;

create or replace function private.workbook_editor_lesson_state()
returns trigger language plpgsql security definer set search_path = ''
as $state$
begin
  if new.status = 'draft' and new.is_published is false and (
    new.content_json->>'ultimateDraft' = 'true'
    or (tg_op = 'UPDATE' and old.status = 'in_production')
    or exists (
      select 1 from public.digital_workbook_sections s
      join public.digital_workbooks w on w.id = s.workbook_id
      where w.is_active and s.lesson_id = new.id
    )
  ) then
    new.status := 'in_production';
  end if;
  if tg_op <> 'UPDATE' or old.status <> 'in_production' then
    return new;
  end if;
  if new.is_published is not true and new.status <> 'published' then
    return new;
  end if;

  -- A checkbox, a completed rendering or an old browser test cannot release
  -- the row. Match the reviewed lesson, exact media and authenticated test run.
  if new.status is distinct from 'published' or new.is_published is not true
     or new.approved is not true or new.media_quality_status is distinct from 'approved'
     or new.video_status is distinct from 'complete' or nullif(trim(new.video_url),'') is null
     or not exists (
       select 1
       from public.ultimate_course_builds b
       join public.ultimate_lesson_builds l on l.build_id = b.id
       join public.ultimate_learner_test_evidence e on e.lesson_build_id = l.id
       join public.video_jobs j on j.id = new.video_job_id
         and j.lesson_id = new.id and j.course_id = new.course_id
       where b.course_id = new.course_id and b.id::text = new.content_json->>'buildId'
         and b.status not in ('archived','cancelled')
         and b.profile->'ownerPaused' = 'false'::jsonb
         and b.profile->'canonicalLessonIds'->>l.competency_id = new.id::text
         and l.id::text = new.content_json->>'sourceLessonBuildId'
         and l.status = 'built'
         and l.artifacts #>> '{finished_media_qa,mediaQA,pass}' = 'true'
         and l.artifacts #>> '{instructional_qa,instructionalQA,pass}' = 'true'
         and l.artifacts #>> '{narration_qa,narrationQA,pass}' = 'true'
         and l.artifacts #>> '{selective_repair,repair,unresolved}' = '0'
         and l.artifacts #>> '{learner_runthrough,learnerQA,pass}' = 'true'
         and l.artifacts #>> '{learner_runthrough,learnerRuntimeEvidence,evidence,testRunId}' = e.evidence->>'testRunId'
         and nullif(e.signature,'') is not null
         and e.media_sha256 = l.artifacts #>> '{finished_media_qa,mediaQA,inspection,mediaSha256}'
         and e.media_sha256 = new.media_quality_evidence->>'mediaSha256'
         and j.quality_evidence->>'sourceLessonBuildId' = l.id::text
         and j.quality_evidence->>'mediaSha256' = e.media_sha256
         and j.status = 'complete' and j.review_status = 'approved'
         and j.video_url = new.video_url
     ) then
    raise exception 'WORKBOOK_LESSON_RELEASE_EVIDENCE_REQUIRED:%', new.id;
  end if;
  return new;
end
$state$;
revoke all on function private.workbook_editor_lesson_state() from public, anon, authenticated;
drop trigger if exists workbook_editor_lesson_state on public.course_lessons;
create trigger workbook_editor_lesson_state
  before insert or update of status, is_published on public.course_lessons
  for each row execute function private.workbook_editor_lesson_state();

-- A lesson can be authored before its workbook link exists.
create or replace function private.track_workbook_editor_lesson()
returns trigger language plpgsql security definer set search_path = ''
as $track$
begin
  if tg_table_name = 'digital_workbooks' then
    update public.course_lessons l set status = 'in_production'
    from public.digital_workbook_sections s
    where s.workbook_id = new.id and s.lesson_id = l.id
      and l.status = 'draft' and l.is_published is false;
  else
    update public.course_lessons l set status = 'in_production'
    where l.id = new.lesson_id and l.status = 'draft' and l.is_published is false
      and exists (select 1 from public.digital_workbooks where id = new.workbook_id and is_active);
  end if;
  return new;
end
$track$;
revoke all on function private.track_workbook_editor_lesson() from public, anon, authenticated;
drop trigger if exists track_workbook_editor_lesson on public.digital_workbook_sections;
create trigger track_workbook_editor_lesson
  after insert or update of workbook_id, lesson_id on public.digital_workbook_sections
  for each row when (new.lesson_id is not null)
  execute function private.track_workbook_editor_lesson();
drop trigger if exists track_activated_workbook_lessons on public.digital_workbooks;
create trigger track_activated_workbook_lessons
  after update of is_active on public.digital_workbooks
  for each row when (new.is_active and old.is_active is distinct from true)
  execute function private.track_workbook_editor_lesson();

update public.course_lessons l set status = 'in_production'
where l.status = 'draft' and l.is_published is false
  and exists (
    select 1 from public.digital_workbook_sections s
    join public.digital_workbooks w on w.id = s.workbook_id
    where w.is_active and s.lesson_id = l.id
  );
