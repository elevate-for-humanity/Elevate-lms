-- Employer Hours Review scope: EMPLOYER and HOST SHOP are two different things.
--
-- An apprentice trains at a HOST SHOP (apprentice_placements.shop_id,
-- apprentices.host_shop_id / apprentices.shop_id). Hours approval authority
-- lives with the host shop and is NOT changed by this migration.
--
-- An EMPLOYER is a separate entity (public.employers) that hires / places /
-- sponsors. The employer portal's Hours Review must scope ONLY by the
-- employer-side relationships that exist in the data model:
--   1. apprentices.employer_id      -> employers.id (the apprentice's employer link)
--   2. job_placements.employer_id   -> employers.id (employer placements;
--      the placed person is job_placements.user_id / student_id)
-- Host-shop linkage is never used to scope an employer view.
--
-- Before this migration the employer Hours Review could never return rows:
-- it read public.apprentices and public.hour_entries with the caller's
-- session client, and neither table granted an employer session any read
-- path to another person's rows. This migration builds the read path on the
-- employer relationship:
--   * rpc_private.is_employer_linked_student(uuid) - definer helper that
--     answers "is this student linked to an employer the caller owns?"
--     using ONLY the two employer-side relationships above.
--   * employer_review_select - a SELECT-only RLS policy on hour_entries
--     keyed on that helper. No INSERT/UPDATE/DELETE is granted: employers
--     can review hours, never approve, reject, or edit them.
--   * public.employer_hours_review / public.employer_hours_review_stats -
--     guarded SECURITY DEFINER readers the portal uses (they also join the
--     profile name/email the session client cannot read for other users).
-- Where no employer-apprentice linkage exists yet, every reader above
-- returns nothing: the queue stays honestly empty. No linkage rows are
-- created by this migration.

create or replace function rpc_private.is_employer_linked_student(p_student_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $$
begin
  if p_student_user_id is null then
    return false;
  end if;

  return exists (
    select 1
    from public.employers e
    where e.owner_user_id = (select auth.uid())
      and (
        exists (
          select 1
          from public.apprentices a
          where a.employer_id = e.id
            and a.user_id = p_student_user_id
            and a.status = 'active'
        )
        or exists (
          select 1
          from public.job_placements jp
          where jp.employer_id = e.id
            and (jp.user_id = p_student_user_id or jp.student_id = p_student_user_id)
        )
      )
  );
end;
$$;

revoke all on function rpc_private.is_employer_linked_student(uuid) from public, anon;
grant execute on function rpc_private.is_employer_linked_student(uuid) to authenticated, service_role;

drop policy if exists employer_review_select on public.hour_entries;
create policy employer_review_select on public.hour_entries
  for select to authenticated
  using (rpc_private.is_employer_linked_student(user_id));

create or replace function public.employer_hours_review(
  p_employer_id uuid,
  p_status text default null
)
returns table (
  id uuid,
  work_date date,
  hours_claimed numeric,
  category text,
  source_type text,
  status text,
  notes text,
  created_at timestamptz,
  user_id uuid,
  student_full_name text,
  student_email text
)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $$
begin
  -- Guard: the caller must own this employer record (or be an admin).
  if not (
    rpc_private.is_admin()
    or exists (
      select 1
      from public.employers e
      where e.id = p_employer_id
        and e.owner_user_id = (select auth.uid())
    )
  ) then
    return;
  end if;

  return query
  select
    h.id,
    h.work_date,
    h.hours_claimed,
    h.category,
    h.source_type,
    h.status,
    h.notes,
    h.created_at,
    h.user_id,
    p.full_name,
    p.email
  from public.hour_entries h
  left join public.profiles p on p.id = h.user_id
  where (p_status is null or h.status = p_status)
    and h.user_id in (
      select a.user_id
      from public.apprentices a
      where a.employer_id = p_employer_id
        and a.status = 'active'
        and a.user_id is not null
      union
      select coalesce(jp.user_id, jp.student_id)
      from public.job_placements jp
      where jp.employer_id = p_employer_id
        and coalesce(jp.user_id, jp.student_id) is not null
    )
  order by h.work_date desc nulls last, h.created_at desc;
end;
$$;

revoke all on function public.employer_hours_review(uuid, text) from public, anon;
grant execute on function public.employer_hours_review(uuid, text) to authenticated, service_role;

create or replace function public.employer_hours_review_stats(p_employer_id uuid)
returns table (
  pending_count bigint,
  approved_count bigint,
  rejected_count bigint,
  total_approved_hours numeric
)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $$
begin
  -- Guard: the caller must own this employer record (or be an admin).
  if not (
    rpc_private.is_admin()
    or exists (
      select 1
      from public.employers e
      where e.id = p_employer_id
        and e.owner_user_id = (select auth.uid())
    )
  ) then
    return query select 0::bigint, 0::bigint, 0::bigint, 0::numeric;
    return;
  end if;

  return query
  select
    count(*) filter (where h.status = 'pending'),
    count(*) filter (where h.status = 'approved'),
    count(*) filter (where h.status = 'rejected'),
    coalesce(sum(coalesce(h.accepted_hours, h.hours_claimed)) filter (where h.status = 'approved'), 0)
  from public.hour_entries h
  where h.user_id in (
    select a.user_id
    from public.apprentices a
    where a.employer_id = p_employer_id
      and a.status = 'active'
      and a.user_id is not null
    union
    select coalesce(jp.user_id, jp.student_id)
    from public.job_placements jp
    where jp.employer_id = p_employer_id
      and coalesce(jp.user_id, jp.student_id) is not null
  );
end;
$$;

revoke all on function public.employer_hours_review_stats(uuid) from public, anon;
grant execute on function public.employer_hours_review_stats(uuid) to authenticated, service_role;
