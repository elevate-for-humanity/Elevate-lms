-- Stop new distribution without deleting the underlying offering, rewriting
-- an award, changing a charge or cascading through either completion table.
create function public.restricted_training_source(item jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $$
declare
  label text;
  depth integer;
  token text;
  code integer;
begin
  for label in select lower(normalize(value, NFKC)) from jsonb_each_text(item)
    where key in ('provider','partner_name','title','external_url','activation_url',
      'launch_url','description','credential_type','credential_name','enrollment_instructions',
      'login_instructions','support_included','fee_label','provider_course_id','notes')
      and value is not null
  loop
    for depth in 0..3 loop
      label := translate(label, U&'\200B\200C\200D\200E\200F\FEFF', '');
      for token in select distinct m[1] from regexp_matches(label, '(&#([0-9]{1,3}|x[0-9a-f]{1,2});?)', 'g') m loop
        if token like '&#x%' then
          code := get_byte(decode(lpad(rtrim(substr(token,4),';'),2,'0'),'hex'),0);
        else
          code := rtrim(substr(token,3),';')::int;
        end if;
        if code between 32 and 126 then
          label := replace(label,token,lower(chr(code)));
        end if;
      end loop;
      if label ~ 'cour[.[:space:]_-]*sera|grow[.]google/(intl/[^/]+/)?certificates/(it-support|cybersecurity|data-analytics|project-management|ai-essentials|ux-design)([/?#[:space:]]|$)' then
        return true;
      end if;
      exit when label !~ '%[2-7][a-f0-9]|&#';
      for token in select distinct m[1] from regexp_matches(label, '(%[2-7][a-f0-9])', 'g') m loop
        label := replace(label,token,lower(chr(get_byte(decode(substr(token,2),'hex'),0))));
      end loop;
    end loop;
  end loop;
  return false;
end;
$$;
revoke all on function public.restricted_training_source(jsonb) from public, anon, authenticated;
grant execute on function public.restricted_training_source(jsonb) to authenticated, service_role;

create function public.guard_external_training_source()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if public.restricted_training_source(to_jsonb(new)) then
    raise exception 'Restricted external training source' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_external_training_source() from public, anon, authenticated;

create trigger guard_external_training_source before insert or update on public.program_external_courses
for each row when (new.is_active) execute function public.guard_external_training_source();
create trigger guard_external_training_source before insert or update of title,provider,description,external_url,approval_status on public.external_modules
for each row execute function public.guard_external_training_source();
create trigger guard_external_training_source before insert or update of title,partner_name,launch_url,description on public.external_partner_modules
for each row execute function public.guard_external_training_source();
create trigger guard_external_training_source before insert or update of provider,provider_course_id,activation_url,notes on public.external_course_access
for each row execute function public.guard_external_training_source();
create trigger guard_external_training_source before insert or update of login_instructions on public.external_course_completions
for each row execute function public.guard_external_training_source();

update public.program_external_courses c set is_active=false, updated_at=now()
where c.is_active and public.restricted_training_source(to_jsonb(c));
