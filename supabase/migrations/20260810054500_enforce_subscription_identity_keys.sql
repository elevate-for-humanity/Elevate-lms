-- Replay guard (2027-01-02): this file re-states the two identity-key
-- constraints already created by its earlier twin
-- 20260810053951_enforce_subscription_identity_keys.sql (the version
-- production actually applied). On a fresh preview replay the twin runs
-- first, so the unguarded ADD CONSTRAINT statements failed with 42P07
-- (constraint already exists). Each creation is now wrapped in a
-- pg_constraint existence check; where the constraint is absent the
-- original statement executes unchanged, so the end state is identical.

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'user_app_subscriptions_user_app_key'
      and conrelid = 'public.user_app_subscriptions'::regclass
  ) then
    alter table public.user_app_subscriptions
      add constraint user_app_subscriptions_user_app_key unique (user_id, app_slug);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'organization_subscriptions_organization_key'
      and conrelid = 'public.organization_subscriptions'::regclass
  ) then
    alter table public.organization_subscriptions
      add constraint organization_subscriptions_organization_key unique (organization_id);
  end if;
end $$;
