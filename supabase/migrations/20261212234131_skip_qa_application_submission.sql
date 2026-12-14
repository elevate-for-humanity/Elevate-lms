-- Disposable QA applications can be removed before the admissions worker runs.
-- Guard older producers during rollout, preserving historical jobs and retries.
create or replace function public.skip_qa_application_submission()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if new.type = 'application_submitted'
     and lower(new.payload->>'email') ~ '@qa[.]invalid[[:space:]]*$' then
    return null;
  end if;
  return new;
end;
$$;

create or replace trigger skip_qa_application_submission
before insert on public.job_queue
for each row execute function public.skip_qa_application_submission();
create temporary table admission_probe(type text, payload jsonb) on commit drop;
create trigger probe before insert on admission_probe for each row execute function public.skip_qa_application_submission();
insert into admission_probe values
('application_submitted','{"email":"qa-tech-eval-learner@qa.invalid"}'),
('application_submitted','{"email":" phase32@QA.INVALID "}'),
('application_submitted','{"email":"person@qa.invalid.example"}'),
('application_submitted','{"email":"student@example.org"}'),
('application_submitted','{}'),
('other','{"email":"qa@qa.invalid"}');
do $$
begin
  if (select count(*) from admission_probe) <> 4 or exists
    (select from admission_probe where type='application_submitted' and lower(trim(payload->>'email')) like '%@qa.invalid') then
    raise exception 'Admissions queue guard regression';
  end if;
end;
$$;
