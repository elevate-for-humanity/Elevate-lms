begin;

-- Private review content is retrieved by the server after verifying the actor
-- and current workspace. Other Studio runs retain their existing policies.
create policy studio_team_review_private_read on public.studio_runs
  as restrictive for select to authenticated
  using (
    (context->>'mode') is distinct from 'owned-team-review'
    and coalesce(idempotency_key, '') not like 'owned-team-review:%'
  );

-- The application only writes through this updatable view. Deploying code
-- before this migration cannot put private drafts into an unprotected table.
create view public.studio_owned_team_review_runs with (security_invoker = true) as
  select id, status, started_at, completed_at, context, result, failure,
         user_id, organization_id, conversation_id, command, goal, idempotency_key
    from public.studio_runs
   where context->>'mode' = 'owned-team-review'
     and idempotency_key like 'owned-team-review:%'
  with local check option;
revoke all on public.studio_owned_team_review_runs from public, anon, authenticated, service_role;
grant select, insert, update on public.studio_owned_team_review_runs to service_role;

commit;
