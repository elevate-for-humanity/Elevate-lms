-- Readiness hardening only. No approval, staff attestation, site readiness or questions are seeded.
-- Apply through the reviewed migration release process; never use production for a mock exam.
alter table public.epa_certification_authority
 add column if not exists program_address text,
 add column if not exists allowed_site_ids uuid[] not null default '{}',
 add column if not exists allowed_exam_types text[] not null default '{}',
 add column if not exists approval_verified_by uuid references public.profiles(id),
 add column if not exists approval_verified_at timestamptz;
alter table public.epa_certification_authority add constraint epa_approval_document_required
 check(status <> 'approved' or (nullif(trim(approval_evidence_key),'') is not null
 and approved_at is not null and approval_verified_by is not null
 and approval_verified_at is not null and nullif(trim(program_address),'') is not null)) not valid;

create table public.epa_testing_sites (
 id uuid primary key default gen_random_uuid(), name text not null, address text not null,
 status text not null default 'pending' check(status in ('pending','ready','suspended')),
 capacity integer not null default 1 check(capacity=1),
 readiness_evidence_key text, reviewed_by uuid references public.profiles(id), reviewed_at timestamptz,
 check(status<>'ready' or (nullif(trim(readiness_evidence_key),'') is not null and reviewed_by is not null and reviewed_at is not null))
);
alter table public.epa_proctor_registrations
 add column if not exists site_id uuid references public.epa_testing_sites(id),
 add column if not exists training_evidence_key text,
 add column if not exists conflict_evidence_key text;
alter table public.exam_sessions add column if not exists epa_site_id uuid references public.epa_testing_sites(id);
create index epa_session_site_idx on public.exam_sessions(epa_site_id,status);

create table testing_private.epa_bank_versions (
 version text primary key, source_reference text not null check(length(trim(source_reference))>0),
 received_at timestamptz not null, custody_evidence_key text not null check(length(trim(custody_evidence_key))>0),
 custodian_id uuid not null references public.profiles(id),
 status text not null default 'received' check(status in ('received','active','retired')),
 reviewer_id uuid references public.profiles(id), reviewed_at timestamptz, review_evidence_key text,
 blueprint jsonb not null,
 check(status<>'active' or (reviewer_id is not null and reviewer_id<>custodian_id and reviewed_at is not null
 and nullif(trim(review_evidence_key),'') is not null))
);
alter table testing_private.epa_questions add column if not exists topic text;
alter table testing_private.epa_attempt_items add column if not exists topic text;
alter table public.epa_native_attempts
 add column if not exists site_id uuid references public.epa_testing_sites(id),
 add column if not exists issuer_name text,
 add column if not exists issuer_address text,
 add column if not exists approval_date date,
 add column if not exists proctor_name text,
 add column if not exists proctor_contact text,
 add column if not exists directory_notice_at timestamptz,
 add column if not exists candidate_acknowledged_at timestamptz,
 add column if not exists last_checkpoint_at timestamptz,
 add column if not exists due_at timestamptz,
 add column if not exists interrupted_at timestamptz;

create table testing_private.epa_record_history (
 id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
 actor_id uuid, entity_type text not null, entity_id text not null, operation text not null,
 before_state jsonb, after_state jsonb
);
create table public.epa_delivery_records (
 id uuid primary key default gen_random_uuid(), attempt_id uuid not null references public.epa_native_attempts(id),
 kind text not null check(kind in ('results','card','replacement','report','transfer')),
 evidence_key text not null check(length(trim(evidence_key))>0),
 recorded_by uuid not null references public.profiles(id), delivered_at timestamptz not null,
 reason text, created_at timestamptz not null default now()
);
alter table public.epa_testing_sites enable row level security;
alter table public.epa_delivery_records enable row level security;
alter table testing_private.epa_bank_versions enable row level security;
alter table testing_private.epa_record_history enable row level security;
revoke all on public.epa_testing_sites,public.epa_delivery_records from public,anon,authenticated;
grant all on public.epa_testing_sites,public.epa_delivery_records to service_role;
grant all on testing_private.epa_bank_versions,testing_private.epa_record_history to service_role;
create trigger retain_epa_record_history before update or delete on testing_private.epa_record_history
 for each row execute function testing_private.retain_exam_evidence();
create trigger retain_epa_delivery_records before update or delete on public.epa_delivery_records
 for each row execute function testing_private.retain_exam_evidence();

create function testing_private.epa_history() returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid:=coalesce(auth.uid(),nullif(current_setting('app.exam_actor',true),'')::uuid); old_value jsonb; new_value jsonb;
begin
 old_value:=case when tg_op='INSERT' then null else to_jsonb(old) end;
 new_value:=to_jsonb(new);
 -- No protected question text, choices or keys in the ordinary audit trail.
 if tg_table_name='epa_questions' then
  old_value:=old_value-'prompt'-'choices'-'correct_index'; new_value:=new_value-'prompt'-'choices'-'correct_index';
 end if;
 insert into testing_private.epa_record_history(actor_id,entity_type,entity_id,operation,before_state,after_state)
 values(actor,tg_table_name,coalesce(new_value->>'id',new_value->>'version'),tg_op,old_value,new_value);
 return new;
end $$;
create trigger epa_attempt_history after insert or update on public.epa_native_attempts for each row execute function testing_private.epa_history();
create trigger epa_bank_history after insert or update on testing_private.epa_bank_versions for each row execute function testing_private.epa_history();
create trigger epa_question_history after insert or update on testing_private.epa_questions for each row execute function testing_private.epa_history();
create trigger epa_site_history after insert or update on public.epa_testing_sites for each row execute function testing_private.epa_history();
create trigger epa_delivery_history after insert on public.epa_delivery_records for each row execute function testing_private.epa_history();

create function testing_private.protect_epa_attempt() returns trigger language plpgsql set search_path='' as $$
declare mutable text[]:=array['last_checkpoint_at','submitted_at','section_results','passed','certificate_number','certificate_issued_at','candidate_acknowledged_at','directory_notice_at','directory_opt_out','interrupted_at'];
begin
 if (to_jsonb(new)-mutable) is distinct from (to_jsonb(old)-mutable) then
  raise exception 'Permanent attempt identity, issuer, site and form cannot be overwritten';
 end if;
 if coalesce(current_setting('app.epa_write',true),'') not in ('checkpoint','submit','issue','acknowledge','interrupt') then
  raise exception 'Use an audited EPA operation to change an attempt';
 end if;
 return new;
end $$;
create trigger protect_epa_attempt before update on public.epa_native_attempts for each row execute function testing_private.protect_epa_attempt();
create function testing_private.protect_epa_items() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'Selected examination items are permanent'; end if;
 if (to_jsonb(new)-'answer_index') is distinct from (to_jsonb(old)-'answer_index')
 or coalesce(current_setting('app.epa_write',true),'') not in ('checkpoint','submit') then
  raise exception 'Selected form and scoring key are immutable';
 end if;
 return new;
end $$;
create trigger protect_epa_items before update or delete on testing_private.epa_attempt_items for each row execute function testing_private.protect_epa_items();
create function testing_private.protect_epa_bank() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
  if not exists(select 1 from testing_private.epa_bank_versions where version=new.bank_version and status='received') then raise exception 'Import into a received, unreviewed bank version only'; end if;
  return new;
 end if;
 if tg_op='DELETE' or exists(select 1 from testing_private.epa_bank_versions where version=old.bank_version and status in ('active','retired')) or exists(select 1 from public.epa_native_attempts where bank_version=old.bank_version) then
  raise exception 'Retain question bank versions; import corrections as a new version';
 end if;
 return new;
end $$;
create trigger protect_epa_bank before insert or update or delete on testing_private.epa_questions for each row execute function testing_private.protect_epa_bank();

create function testing_private.epa_actor(p_actor uuid,p_admin boolean default false) returns void language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.profiles where id=p_actor and is_active is distinct from false and suspended is distinct from true
 and (not p_admin or role in ('admin','super_admin'))) then raise exception 'Authorized active account required'; end if;
 perform set_config('app.exam_actor',p_actor::text,true);
end $$;
create function testing_private.epa_authorized() returns void language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.epa_certification_authority where id='elevate' and status='approved'
 and approved_at<=current_date and approval_verified_by is not null and approval_verified_at is not null
 and nullif(trim(approval_evidence_key),'') is not null and nullif(trim(program_address),'') is not null) then
 raise exception 'Verified EPA approval is required before independent examination operations'; end if;
end $$;

-- Replace the unreviewed import path: legacy call cannot activate a bank.
create or replace function public.epa_import_question_bank(p_actor uuid,p_version text,p_questions jsonb) returns integer language plpgsql security invoker set search_path='' as $$
begin raise exception 'A custody manifest and independent bank review are required; use the reviewed import operation'; end $$;
create function public.epa_receive_question_bank(p_actor uuid,p_version text,p_manifest jsonb,p_questions jsonb) returns integer language plpgsql security invoker set search_path='' as $$
declare n int;
begin
 perform testing_private.epa_actor(p_actor,true); perform testing_private.epa_authorized();
 if nullif(trim(p_version),'') is null or jsonb_typeof(p_questions) is distinct from 'array'
 or jsonb_array_length(p_questions)<1 or jsonb_array_length(p_questions)>2000 then raise exception 'Invalid bank import'; end if;
 insert into testing_private.epa_bank_versions(version,source_reference,received_at,custody_evidence_key,custodian_id,blueprint)
 values(p_version,p_manifest->>'sourceReference',(p_manifest->>'receivedAt')::timestamptz,p_manifest->>'custodyEvidenceKey',p_actor,p_manifest->'blueprint');
 if exists(select 1 from jsonb_array_elements(p_questions) q where nullif(trim(q->>'sourceReference'),'') is null
 or nullif(trim(q->>'prompt'),'') is null or nullif(trim(q->>'topic'),'') is null) then raise exception 'Source, topic and content required for each item'; end if;
 insert into testing_private.epa_questions(bank_version,source_reference,section,topic,prompt,choices,correct_index,active)
 select p_version,q->>'sourceReference',q->>'section',q->>'topic',q->>'prompt',q->'choices',(q->>'correctIndex')::int,false from jsonb_array_elements(p_questions) q;
 get diagnostics n=row_count; return n;
end $$;
create function public.epa_review_question_bank(p_actor uuid,p_version text,p_evidence text,p_activate boolean) returns boolean language plpgsql security invoker set search_path='' as $$
declare b testing_private.epa_bank_versions; section_key text; topic_key text; quota int; total int; pool_total int; available_items int; expected text[];
begin
 perform testing_private.epa_actor(p_actor,true); perform testing_private.epa_authorized();
 select * into b from testing_private.epa_bank_versions where version=p_version for update;
 if not found or b.custodian_id=p_actor or nullif(trim(p_evidence),'') is null then raise exception 'Independent reviewer and evidence required'; end if;
 if b.status='retired' then raise exception 'Retired versions cannot be reactivated'; end if;
 if not p_activate then
  update testing_private.epa_bank_versions set status='retired',reviewer_id=p_actor,reviewed_at=now(),review_evidence_key=p_evidence where version=p_version;
  perform set_config('app.epa_write','interrupt',true);
  update public.epa_native_attempts n set interrupted_at=now() where bank_version=p_version and submitted_at is null and exists(select 1 from public.exam_sessions s where s.id=n.session_id and s.status::text='in_progress');
  update public.exam_sessions set review_status='flagged' where status::text='in_progress' and id in (select session_id from public.epa_native_attempts where bank_version=p_version and submitted_at is null);
  return true;
 end if;
 foreach section_key in array array['core','type_i','type_ii','type_iii'] loop
  expected:=case when section_key='core' then array['environment','regulations','industry'] else array['leak_detection','recovery','safety','shipping','disposal'] end;
  if jsonb_typeof(b.blueprint->section_key) is distinct from 'object'
  or (select count(*) from jsonb_object_keys(b.blueprint->section_key))<>cardinality(expected) then raise exception 'Complete topic blueprint required'; end if;
  total:=0; pool_total:=0;
  foreach topic_key in array expected loop
   quota:=(b.blueprint->section_key->>topic_key)::int;
   if quota is null or quota<1 or quota>25 then raise exception 'Invalid topic quota'; end if;
   select count(*) into available_items from testing_private.epa_questions where bank_version=p_version and section=section_key and topic=topic_key;
   if available_items<quota then raise exception 'Insufficient topic pool'; end if;
   pool_total:=pool_total+available_items;
   total:=total+quota;
  end loop;
  if total<>25 then raise exception 'Each section blueprint must total 25'; end if;
  if pool_total<=25 then raise exception 'Alternate section forms require more than 25 mapped items'; end if;
 end loop;
 update testing_private.epa_bank_versions set status='active',reviewer_id=p_actor,reviewed_at=now(),review_evidence_key=p_evidence where version=p_version;
 return true;
end $$;

-- A distinct native session purpose prevents replacing a vendor exam session.
create function public.epa_prepare_session(p_actor uuid,p_session uuid,p_site uuid) returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform testing_private.epa_actor(p_actor);
 if not exists(select 1 from public.exam_sessions where id=p_session and proctor_id=p_actor and status::text='checked_in'
 and provider::text='other' and exam_name like 'Elevate EPA 608%') then raise exception 'Assigned independent EPA session required; do not reuse a vendor session'; end if;
 if not exists(select 1 from public.epa_testing_sites where id=p_site and status='ready') then raise exception 'Reviewed testing site required'; end if;
 if exists(select 1 from public.epa_native_attempts where session_id=p_session) then raise exception 'Session already has an attempt'; end if;
 update public.exam_sessions set epa_site_id=p_site where id=p_session;
 return true;
end $$;
create or replace function public.epa_start_native_exam(p_actor uuid,p_session uuid,p_exam_type text,p_bank_version text,p_candidate_address text,p_candidate_city text,p_opt_out boolean default true)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.exam_sessions; r public.epa_proctor_registrations; a public.epa_certification_authority; site public.epa_testing_sites; b testing_private.epa_bank_versions;
 attempt uuid; section_key text; sections text[]; topic_key text; quota int; pos int:=0; q record; contact text;
begin
 perform testing_private.epa_actor(p_actor); perform testing_private.epa_authorized();
 if not exists(select 1 from public.profiles where id=p_actor and role in ('admin','super_admin','proctor','test_admin','staff')) then raise exception 'Current proctor duty required'; end if;
 perform 1 from public.profiles where id=p_actor for update;
 select * into a from public.epa_certification_authority where id='elevate';
 if p_exam_type is null or p_exam_type not in ('type_i','type_ii','type_iii','universal') then raise exception 'Invalid exam type'; end if;
 if not(p_exam_type=any(a.allowed_exam_types)) then raise exception 'Exam type is outside recorded EPA approval scope'; end if;
 select * into s from public.exam_sessions where id=p_session for update;
 if not found or s.proctor_id is distinct from p_actor or s.student_id is null or s.student_id=p_actor then raise exception 'Assigned proctor and separate candidate required'; end if;
 perform testing_private.epa_actor(s.student_id); perform testing_private.epa_actor(p_actor);
 if s.status::text<>'checked_in' or s.id_verified is distinct from true or s.id_type is null then raise exception 'Verified ID and checked-in session required'; end if;
 if s.provider::text<>'other' or s.exam_name not like 'Elevate EPA 608%' then raise exception 'Independent EPA session required'; end if;
 if s.delivery_method<>'in_person' or not ('in_person'=any(a.allowed_delivery)) then raise exception 'Only approved in-person delivery is supported'; end if;
 select * into site from public.epa_testing_sites where id=s.epa_site_id for update;
 if not found or site.status<>'ready' then raise exception 'Reviewed testing site required'; end if;
 if not(site.id=any(a.allowed_site_ids)) then raise exception 'Site is outside recorded EPA approval scope'; end if;
 if exists(select 1 from public.exam_sessions where status::text='in_progress' and (epa_site_id=site.id or proctor_id=p_actor)) then raise exception 'Initial one-candidate site and proctor capacity reached'; end if;
 select * into r from public.epa_proctor_registrations where user_id=p_actor and site_id=site.id and status='active'
 and training_verified_at is not null and nullif(trim(training_evidence_key),'') is not null and nullif(trim(conflict_evidence_key),'') is not null order by approved_at desc limit 1;
 if not found then raise exception 'Trained, conflict-reviewed proctor registration for this site required'; end if;
 select * into b from testing_private.epa_bank_versions where version=p_bank_version for share;
 if not found or b.status<>'active' then raise exception 'Independently reviewed active bank required'; end if;
 if p_actor in (b.custodian_id,b.reviewer_id) then raise exception 'Bank custodian or reviewer cannot proctor this bank'; end if;
 if length(trim(coalesce(p_candidate_address,'')))<5 or length(trim(coalesce(p_candidate_city,'')))<2 then raise exception 'Complete candidate mailing address and city required'; end if;
 select email into contact from public.profiles where id=p_actor;
 if nullif(trim(contact),'') is null then raise exception 'Actual proctor contact required'; end if;
 sections:=case when p_exam_type='universal' then array['core','type_i','type_ii','type_iii'] else array['core',p_exam_type] end;
 update public.exam_sessions set exam_name='Elevate EPA 608 — '||p_exam_type where id=s.id;
 insert into public.epa_native_attempts(session_id,candidate_id,proctor_registration_id,exam_type,bank_version,candidate_name,candidate_address,candidate_city,
 site_name,site_address,site_id,issuer_name,issuer_address,approval_date,proctor_name,proctor_contact,directory_opt_out,expires_at,due_at)
 values(s.id,s.student_id,r.id,p_exam_type,p_bank_version,s.student_name,p_candidate_address,p_candidate_city,site.name,site.address,site.id,a.legal_name,a.program_address,a.approved_at,
 s.proctor_name,contact,true,now()+make_interval(mins=>greatest(1,least(coalesce(s.duration_min,180),240))),now()+interval '30 days') returning id into attempt;
 foreach section_key in array sections loop
  for topic_key,quota in select key,value::int from jsonb_each_text(b.blueprint->section_key) order by key loop
   -- gen_random_uuid uses PostgreSQL's secure random UUID generator, not random().
   for q in select * from testing_private.epa_questions where bank_version=p_bank_version and section=section_key and topic=topic_key order by gen_random_uuid() limit quota loop
    pos:=pos+1;
    insert into testing_private.epa_attempt_items(attempt_id,position,question_id,section,topic,prompt,choices,correct_index)
    values(attempt,pos,q.id,q.section,q.topic,q.prompt,q.choices,q.correct_index);
   end loop;
  end loop;
 end loop;
 if pos<>cardinality(sections)*25 then raise exception 'Bank no longer satisfies approved blueprint'; end if;
 perform set_config('app.epa_write','start',true);
 update public.exam_sessions set status='in_progress',started_at=now() where id=s.id;
 return jsonb_build_object('attemptId',attempt,'sessionId',s.id,'candidateId',s.student_id);
end $$;

create function public.epa_acknowledge_native_exam(p_actor uuid,p_attempt uuid,p_opt_out boolean) returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform testing_private.epa_actor(p_actor); perform set_config('app.epa_write','acknowledge',true);
 update public.epa_native_attempts set candidate_acknowledged_at=coalesce(candidate_acknowledged_at,now()),directory_notice_at=coalesce(directory_notice_at,now()),directory_opt_out=coalesce(p_opt_out,true)
 where id=p_attempt and candidate_id=p_actor and submitted_at is null and now()<=expires_at;
 if not found then raise exception 'Active candidate attempt required'; end if;
 return true;
end $$;
create function public.epa_checkpoint_native_exam(p_actor uuid,p_attempt uuid,p_answers jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare a public.epa_native_attempts; s public.exam_sessions;
begin
 perform testing_private.epa_actor(p_actor);
 select * into a from public.epa_native_attempts where id=p_attempt for update;
 if not found or a.candidate_id<>p_actor or a.submitted_at is not null or a.candidate_acknowledged_at is null or now()>a.expires_at then raise exception 'Acknowledged active candidate attempt required'; end if;
 select * into s from public.exam_sessions where id=a.session_id;
 if s.status::text<>'in_progress' or s.review_status<>'clear' or a.interrupted_at is not null then raise exception 'Exam is held or interrupted'; end if;
 if jsonb_typeof(p_answers) is distinct from 'array' or jsonb_array_length(p_answers)>100 then raise exception 'Invalid answers'; end if;
 if exists(select 1 from jsonb_array_elements(p_answers) x group by x->>'position' having count(*)>1) then raise exception 'Duplicate answer position'; end if;
 if exists(select 1 from jsonb_array_elements(p_answers) x where x->>'position' is null or x->>'answer' is null or not exists
 (select 1 from testing_private.epa_attempt_items i where i.attempt_id=a.id and i.position=(x->>'position')::int and (x->>'answer')::int>=0 and (x->>'answer')::int<jsonb_array_length(i.choices))) then raise exception 'Unknown question or invalid answer'; end if;
 perform set_config('app.epa_write','checkpoint',true);
 update testing_private.epa_attempt_items i set answer_index=(x->>'answer')::int from jsonb_array_elements(p_answers) x where i.attempt_id=a.id and i.position=(x->>'position')::int;
 update public.epa_native_attempts set last_checkpoint_at=now() where id=a.id;
 return true;
end $$;
create or replace function public.epa_submit_native_exam(p_actor uuid,p_attempt uuid,p_answers jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.epa_native_attempts; s public.exam_sessions; results jsonb; all_passed boolean;
begin
 perform testing_private.epa_actor(p_actor);
 select * into a from public.epa_native_attempts where id=p_attempt for update;
 if not found or a.candidate_id<>p_actor then raise exception 'Candidate access required'; end if;
 select * into s from public.exam_sessions where id=a.session_id for update;
 if s.status::text='voided' or s.review_status<>'clear' or a.interrupted_at is not null then raise exception 'Exam is held, interrupted or invalidated'; end if;
 if a.submitted_at is not null then return jsonb_build_object('passed',a.passed,'sections',a.section_results); end if;
 if s.status::text<>'in_progress' or a.candidate_acknowledged_at is null then raise exception 'Acknowledged exam in progress required'; end if;
 -- On timeout, retain answers successfully saved before expiry; reject late changes.
 if now()<=a.expires_at then perform public.epa_checkpoint_native_exam(p_actor,p_attempt,p_answers); end if;
 select jsonb_object_agg(section,jsonb_build_object('correct',correct,'total',total,'passed',correct*100>=total*70)),bool_and(total=25 and correct*100>=total*70)
 into results,all_passed from (select section,count(*) total,count(*) filter(where answer_index=correct_index) correct from testing_private.epa_attempt_items where attempt_id=a.id group by section) scores;
 if results is null then raise exception 'Exam questions missing'; end if;
 perform set_config('app.epa_write','submit',true); perform set_config('app.epa_grading','true',true);
 update public.epa_native_attempts set submitted_at=now(),section_results=results,passed=all_passed where id=a.id;
 update public.exam_sessions set status='completed',completed_at=now(),result=case when all_passed then 'pass'::public.exam_result else 'fail'::public.exam_result end,
 score=(select count(*) filter(where answer_index=correct_index)*100.0/count(*) from testing_private.epa_attempt_items where attempt_id=a.id) where id=s.id;
 return jsonb_build_object('passed',all_passed,'sections',results);
end $$;
create or replace function public.epa_native_exam_payload(p_actor uuid,p_attempt uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.epa_native_attempts; s public.exam_sessions;
begin
 perform testing_private.epa_actor(p_actor);
 select * into a from public.epa_native_attempts where id=p_attempt;
 if not found or a.candidate_id<>p_actor then raise exception 'Candidate access required'; end if;
 select * into s from public.exam_sessions where id=a.session_id;
 if s.status::text not in ('in_progress','completed') or s.review_status<>'clear' or a.interrupted_at is not null then raise exception 'Exam is held, interrupted or invalidated'; end if;
 return jsonb_build_object('id',a.id,'sessionId',a.session_id,'examType',a.exam_type,'expiresAt',a.expires_at,'submittedAt',a.submitted_at,'passed',a.passed,'sections',a.section_results,
 'acknowledgedAt',a.candidate_acknowledged_at,'directoryOptOut',a.directory_opt_out,'lastCheckpointAt',a.last_checkpoint_at,
 'notice',jsonb_build_object('program',a.issuer_name,'programContact','admissions@elevateforhumanity.org · 463-240-1404','proctor',a.proctor_name,'proctorContact',a.proctor_contact,'resultsDue',a.due_at,'cardDue',a.due_at),
 'questions',case when a.submitted_at is null and now()<=a.expires_at and a.candidate_acknowledged_at is not null then
 (select jsonb_agg(jsonb_build_object('position',position,'section',section,'prompt',prompt,'choices',choices,'savedAnswer',answer_index) order by position) from testing_private.epa_attempt_items where attempt_id=a.id) else '[]'::jsonb end);
end $$;
create or replace function public.epa_issue_native_certificate(p_actor uuid,p_attempt uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.epa_native_attempts; s public.exam_sessions;
begin
 perform testing_private.epa_actor(p_actor,true); perform testing_private.epa_authorized();
 select * into a from public.epa_native_attempts where id=p_attempt for update;
 if not found then raise exception 'Attempt not found'; end if;
 select * into s from public.exam_sessions where id=a.session_id for update;
 if a.passed is distinct from true or s.status::text<>'completed' or s.result::text<>'pass' or s.review_status<>'clear'
 or a.candidate_acknowledged_at is null or a.issuer_name is null or a.submitted_at is null then raise exception 'Verified passing exam, immutable issuer and clear review required'; end if;
 if a.certificate_number is null then
  perform set_config('app.epa_write','issue',true);
  update public.epa_native_attempts set certificate_issued_at=now(),certificate_number='EFH-608-'||upper(replace(gen_random_uuid()::text,'-','')) where id=a.id returning * into a;
  insert into public.exam_session_events(session_id,event_type,actor_id,actor_role,metadata) values(s.id,'certificate_issued',p_actor,'certification_admin',jsonb_build_object('certificate_number',a.certificate_number));
 end if;
 return jsonb_build_object('certificateNumber',a.certificate_number,'candidateName',a.candidate_name,'examType',a.exam_type,'issuedAt',a.certificate_issued_at,'approvalDate',a.approval_date,'issuer',a.issuer_name);
end $$;

create function public.epa_record_delivery(p_actor uuid,p_attempt uuid,p_kind text,p_evidence text,p_delivered_at timestamptz,p_reason text default null) returns uuid language plpgsql security invoker set search_path='' as $$
declare a public.epa_native_attempts; record_id uuid;
begin
 perform testing_private.epa_actor(p_actor,true);
 select * into a from public.epa_native_attempts where id=p_attempt;
 if not found or a.submitted_at is null or p_delivered_at>now() or p_delivered_at<a.started_at then raise exception 'Valid completed attempt and actual delivery time required'; end if;
 if p_kind in ('card','replacement') and a.certificate_number is null then raise exception 'Issued credential required'; end if;
 if p_kind='replacement' and nullif(trim(p_reason),'') is null then raise exception 'Identity verification and replacement reason required'; end if;
 insert into public.epa_delivery_records(attempt_id,kind,evidence_key,recorded_by,delivered_at,reason)
 values(p_attempt,p_kind,p_evidence,p_actor,p_delivered_at,p_reason) returning id into record_id;
 return record_id;
end $$;
create or replace function public.epa_native_activity_report(p_start timestamptz,p_end timestamptz) returns jsonb language sql security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from (
 select t.exam_type,count(*) filter(where submitted_at>=p_start and submitted_at<p_end) attempts,
 count(*) filter(where submitted_at>=p_start and submitted_at<p_end and passed) passed,
 count(*) filter(where submitted_at>=p_start and submitted_at<p_end and not passed) failed,
 round(100.0*count(*) filter(where submitted_at>=p_start and submitted_at<p_end and passed)/nullif(count(*) filter(where submitted_at>=p_start and submitted_at<p_end),0),2) pass_rate,
 round(100.0*count(*) filter(where submitted_at>=p_start and submitted_at<p_end and not passed)/nullif(count(*) filter(where submitted_at>=p_start and submitted_at<p_end),0),2) fail_rate,
 count(*) filter(where certificate_issued_at>=p_start and certificate_issued_at<p_end and certificate_number is not null) certified,
 count(*) filter(where started_at>=p_start and started_at<p_end and submitted_at is null) incomplete
 from unnest(array['type_i','type_ii','type_iii','universal']) t(exam_type) left join public.epa_native_attempts a on a.exam_type=t.exam_type group by t.exam_type order by t.exam_type) t;
$$;
-- Expose metadata only, never bank content or keys, in operational readiness.
create or replace function public.epa_native_readiness() returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_build_object('authority',(select to_jsonb(a) from public.epa_certification_authority a where id='elevate'),
 'sites',(select coalesce(jsonb_agg(s),'[]'::jsonb) from public.epa_testing_sites s),
 'banks',(select coalesce(jsonb_agg(jsonb_build_object('bank_version',version,'status',status,'received_at',received_at,'reviewed_at',reviewed_at)),'[]'::jsonb) from testing_private.epa_bank_versions),
 'proctors',(select coalesce(jsonb_agg(r),'[]'::jsonb) from public.epa_proctor_registrations r));
$$;
-- Internal functions and privileged records remain inaccessible to browser roles.
revoke all on all functions in schema testing_private from public,anon,authenticated;
grant execute on all functions in schema testing_private to service_role;
revoke all on function public.epa_receive_question_bank(uuid,text,jsonb,jsonb),public.epa_review_question_bank(uuid,text,text,boolean),public.epa_prepare_session(uuid,uuid,uuid),public.epa_acknowledge_native_exam(uuid,uuid,boolean),public.epa_checkpoint_native_exam(uuid,uuid,jsonb),public.epa_record_delivery(uuid,uuid,text,text,timestamptz,text) from public,anon,authenticated;
grant execute on function public.epa_receive_question_bank(uuid,text,jsonb,jsonb),public.epa_review_question_bank(uuid,text,text,boolean),public.epa_prepare_session(uuid,uuid,uuid),public.epa_acknowledge_native_exam(uuid,uuid,boolean),public.epa_checkpoint_native_exam(uuid,uuid,jsonb),public.epa_record_delivery(uuid,uuid,text,text,timestamptz,text) to service_role;

create function public.epa_configure_site(p_actor uuid,p_site uuid,p_name text,p_address text,p_evidence text,p_ready boolean) returns uuid language plpgsql security invoker set search_path='' as $$
declare site_id uuid;
begin
 perform testing_private.epa_actor(p_actor,true);
 if nullif(trim(p_name),'') is null or length(trim(coalesce(p_address,'')))<5 or (p_ready and nullif(trim(p_evidence),'') is null) then raise exception 'Actual site name, address and readiness evidence required'; end if;
 if p_site is null then
 insert into public.epa_testing_sites(name,address,status,readiness_evidence_key,reviewed_by,reviewed_at)
 values(trim(p_name),trim(p_address),case when p_ready then 'ready' else 'pending' end,p_evidence,case when p_ready then p_actor end,case when p_ready then now() end) returning id into site_id;
 else
 if exists(select 1 from public.exam_sessions where epa_site_id=p_site and status::text='in_progress') then raise exception 'Cannot change an active testing site'; end if;
 update public.epa_testing_sites set name=trim(p_name),address=trim(p_address),status=case when p_ready then 'ready' else 'pending' end,
 readiness_evidence_key=p_evidence,reviewed_by=case when p_ready then p_actor end,reviewed_at=case when p_ready then now() end where id=p_site returning id into site_id;
 if not found then raise exception 'Site not found'; end if;
 end if;
 return site_id;
end $$;
create function public.epa_register_proctor(p_actor uuid,p_user uuid,p_site uuid,p_training text,p_conflict text,p_active boolean) returns uuid language plpgsql security invoker set search_path='' as $$
declare s public.epa_testing_sites; registration uuid;
begin
 perform testing_private.epa_actor(p_actor,true);
 if p_actor=p_user then raise exception 'A separate administrator must review proctor evidence'; end if;
 if not exists(select 1 from public.profiles where id=p_user and role in ('admin','super_admin','proctor','test_admin','staff') and is_active is distinct from false and suspended is distinct from true) then raise exception 'Active proctor account required'; end if;
 select * into s from public.epa_testing_sites where id=p_site;
 if not found or (p_active and (s.status<>'ready' or nullif(trim(p_training),'') is null or nullif(trim(p_conflict),'') is null)) then raise exception 'Reviewed site, training/mock and conflict evidence required'; end if;
 insert into public.epa_proctor_registrations(user_id,site_id,site_name,site_address,status,training_evidence_key,conflict_evidence_key,training_verified_at,approved_by,approved_at)
 values(p_user,s.id,s.name,s.address,case when p_active then 'active' else 'pending' end,p_training,p_conflict,case when p_active then now() end,case when p_active then p_actor end,case when p_active then now() end)
 on conflict(user_id,site_name) do update set site_id=excluded.site_id,site_address=excluded.site_address,status=excluded.status,
 training_evidence_key=excluded.training_evidence_key,conflict_evidence_key=excluded.conflict_evidence_key,training_verified_at=excluded.training_verified_at,approved_by=excluded.approved_by,approved_at=excluded.approved_at returning id into registration;
 return registration;
end $$;
create function public.epa_interrupt_native_exam(p_actor uuid,p_attempt uuid,p_reason text) returns boolean language plpgsql security invoker set search_path='' as $$
declare a public.epa_native_attempts; s public.exam_sessions;
begin
 perform testing_private.epa_actor(p_actor);
 select * into a from public.epa_native_attempts where id=p_attempt for update;
 select * into s from public.exam_sessions where id=a.session_id;
 if a.id is null or nullif(trim(p_reason),'') is null or (s.proctor_id is distinct from p_actor and not exists(select 1 from public.profiles where id=p_actor and role in ('admin','super_admin'))) then raise exception 'Assigned proctor, active attempt and factual reason required'; end if;
 perform set_config('app.epa_write','interrupt',true);
 update public.epa_native_attempts set interrupted_at=now() where id=a.id;
 update public.exam_sessions set review_status='flagged' where id=s.id;
 insert into public.exam_session_events(session_id,event_type,actor_id,actor_role,metadata) values(s.id,'epa_interruption',p_actor,'proctor',jsonb_build_object('reason',p_reason));
 return true;
end $$;
create function public.epa_resolve_interruption(p_actor uuid,p_attempt uuid,p_reason text,p_resume boolean) returns boolean language plpgsql security invoker set search_path='' as $$
declare a public.epa_native_attempts; s public.exam_sessions;
begin
 perform testing_private.epa_actor(p_actor,true);
 select * into a from public.epa_native_attempts where id=p_attempt for update;
 select * into s from public.exam_sessions where id=a.session_id;
 if a.id is null or a.interrupted_at is null or s.proctor_id=p_actor or nullif(trim(p_reason),'') is null then raise exception 'Independent reviewer and recorded interruption required'; end if;
 if p_resume and a.submitted_at is null then
  perform testing_private.epa_authorized();
  if now()>a.expires_at then raise exception 'Expired attempt cannot resume; arrange a new authorized attempt'; end if;
  if not exists(select 1 from public.epa_proctor_registrations where id=a.proctor_registration_id and status='active')
  or not exists(select 1 from testing_private.epa_bank_versions where version=a.bank_version and status='active')
  or not exists(select 1 from public.epa_testing_sites where id=a.site_id and status='ready')
  or not exists(select 1 from public.epa_certification_authority where id='elevate' and a.site_id=any(allowed_site_ids) and a.exam_type=any(allowed_exam_types)) then raise exception 'Authorized proctor, bank, site and approval scope required to resume'; end if;
 end if;
 perform set_config('app.epa_write','interrupt',true);
 update public.epa_native_attempts set interrupted_at=case when p_resume then null else interrupted_at end where id=a.id;
 update public.exam_sessions set review_status=case when p_resume then 'clear' else 'invalidated' end,status=case when p_resume then status else 'voided' end where id=s.id;
 insert into public.exam_session_events(session_id,event_type,actor_id,actor_role,metadata) values(s.id,'epa_interruption_review',p_actor,'independent_reviewer',jsonb_build_object('resume',p_resume,'reason',p_reason));
 return true;
end $$;
create trigger epa_authority_evidence_history after insert or update on public.epa_certification_authority for each row execute function testing_private.epa_history();
create trigger epa_proctor_evidence_history after insert or update on public.epa_proctor_registrations for each row execute function testing_private.epa_history();
revoke all on function public.epa_configure_site(uuid,uuid,text,text,text,boolean),public.epa_register_proctor(uuid,uuid,uuid,text,text,boolean),public.epa_interrupt_native_exam(uuid,uuid,text),public.epa_resolve_interruption(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.epa_configure_site(uuid,uuid,text,text,text,boolean),public.epa_register_proctor(uuid,uuid,uuid,text,text,boolean),public.epa_interrupt_native_exam(uuid,uuid,text),public.epa_resolve_interruption(uuid,uuid,text,boolean) to service_role;

create function testing_private.protect_epa_bank_manifest() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'Bank custody manifests are permanent'; end if;
 if (to_jsonb(new)-array['status','reviewer_id','reviewed_at','review_evidence_key']) is distinct from
 (to_jsonb(old)-array['status','reviewer_id','reviewed_at','review_evidence_key']) then raise exception 'Import a new version; source and blueprint are immutable'; end if;
 return new;
end $$;
create trigger protect_epa_bank_manifest before update or delete on testing_private.epa_bank_versions for each row execute function testing_private.protect_epa_bank_manifest();
revoke all on function testing_private.protect_epa_bank_manifest() from public,anon,authenticated;
grant execute on function testing_private.protect_epa_bank_manifest() to service_role;

-- Bounded maintenance: finalize saved responses on expired acknowledged attempts.
-- Never grants approval, sends communications, extends timing, or reads bank text into results.
create function public.epa_finalize_expired(p_actor uuid) returns integer language plpgsql security invoker set search_path='' as $$
declare a record; count_finalized integer:=0;
begin
 perform testing_private.epa_actor(p_actor,true);
 for a in select n.id,n.candidate_id,n.session_id from public.epa_native_attempts n join public.exam_sessions s on s.id=n.session_id
 where n.submitted_at is null and n.expires_at<now() and n.candidate_acknowledged_at is not null
 and n.interrupted_at is null and s.status::text='in_progress' and s.review_status='clear'
 and exists(select 1 from public.profiles p where p.id=n.candidate_id and p.is_active is distinct from false and p.suspended is distinct from true)
 order by n.expires_at,n.id limit 100 for update of n skip locked loop
  perform public.epa_submit_native_exam(a.candidate_id,a.id,'[]'::jsonb);
  perform testing_private.epa_actor(p_actor,true);
  insert into public.exam_session_events(session_id,event_type,actor_id,actor_role,metadata)
  values(a.session_id,'epa_expiry_finalized',p_actor,'certification_admin',jsonb_build_object('attempt_id',a.id,'reason','Server finalized responses received before deadline'));
  count_finalized:=count_finalized+1;
 end loop;
 return count_finalized;
end $$;
revoke all on function public.epa_finalize_expired(uuid) from public,anon,authenticated;
grant execute on function public.epa_finalize_expired(uuid) to service_role;

create function testing_private.protect_native_session_scope() returns trigger language plpgsql security definer set search_path='' as $$
declare operation text:=coalesce(current_setting('app.epa_write',true),'');
begin
 if not exists(select 1 from public.epa_native_attempts where session_id=old.id) then return new; end if;
 if (new.epa_site_id is distinct from old.epa_site_id or new.provider is distinct from old.provider
 or new.exam_name is distinct from old.exam_name or new.delivery_method is distinct from old.delivery_method
 or new.id_verified is distinct from old.id_verified or new.id_type is distinct from old.id_type
 or new.duration_min is distinct from old.duration_min) then raise exception 'Native session site, identity check, delivery and exam purpose are frozen'; end if;
 if (new.status is distinct from old.status or new.started_at is distinct from old.started_at or new.completed_at is distinct from old.completed_at)
 and operation not in ('start','submit','interrupt') then raise exception 'Use an audited native examination transition'; end if;
 if new.review_status='clear' and old.review_status<>'clear' and operation<>'interrupt' then raise exception 'Independent review is required before clearing a native hold'; end if;
 return new;
end $$;
create trigger protect_native_session_scope before update on public.exam_sessions for each row execute function testing_private.protect_native_session_scope();
revoke all on function testing_private.protect_native_session_scope() from public,anon,authenticated;
grant execute on function testing_private.protect_native_session_scope() to service_role;

create function public.epa_suspend_proctor(p_actor uuid,p_user uuid,p_site uuid,p_evidence text) returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform testing_private.epa_actor(p_actor,true);
 if nullif(trim(p_evidence),'') is null then raise exception 'Suspension evidence required'; end if;
 update public.epa_proctor_registrations set status='suspended',conflict_evidence_key=p_evidence where user_id=p_user and site_id=p_site;
 if not found then raise exception 'Proctor registration not found'; end if;
 update public.exam_sessions set review_status='flagged' where proctor_id=p_user and epa_site_id=p_site and status::text='in_progress';
 return true;
end $$;
revoke all on function public.epa_suspend_proctor(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.epa_suspend_proctor(uuid,uuid,uuid,text) to service_role;
create function testing_private.hold_unapproved_active_exams() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status<>'approved' or new.allowed_site_ids is distinct from old.allowed_site_ids or new.allowed_exam_types is distinct from old.allowed_exam_types then
 perform set_config('app.epa_write','interrupt',true);
 update public.epa_native_attempts n set interrupted_at=now() where submitted_at is null and exists(select 1 from public.exam_sessions s where s.id=n.session_id and s.status::text='in_progress');
 update public.exam_sessions set review_status='flagged' where status::text='in_progress' and id in(select session_id from public.epa_native_attempts);
 end if;
 return new;
end $$;
create trigger hold_unapproved_active_exams after update on public.epa_certification_authority for each row execute function testing_private.hold_unapproved_active_exams();
revoke all on function testing_private.hold_unapproved_active_exams() from public,anon,authenticated;
grant execute on function testing_private.hold_unapproved_active_exams() to service_role;

-- Indefinite retention also covers bulk deletion, which bypasses row DELETE triggers.
-- Owners can still perform deliberately authorized disaster recovery; routine roles cannot truncate.
revoke truncate on public.epa_native_attempts, public.epa_delivery_records, public.epa_certification_authority,
 public.epa_proctor_registrations, public.epa_testing_sites, public.exam_sessions, public.exam_session_events,
 public.exam_events, testing_private.epa_attempt_items, testing_private.epa_questions,
 testing_private.epa_bank_versions, testing_private.epa_record_history, testing_private.epa_program_events
 from public, anon, authenticated, service_role;
create trigger epa_no_truncate before truncate on public.epa_native_attempts for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on public.epa_delivery_records for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on public.epa_certification_authority for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on public.epa_proctor_registrations for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on public.epa_testing_sites for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on public.exam_sessions for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on public.exam_session_events for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on public.exam_events for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on testing_private.epa_attempt_items for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on testing_private.epa_questions for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on testing_private.epa_bank_versions for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on testing_private.epa_record_history for each statement execute function testing_private.retain_exam_evidence();
create trigger epa_no_truncate before truncate on testing_private.epa_program_events for each statement execute function testing_private.retain_exam_evidence();
