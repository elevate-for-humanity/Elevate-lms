-- 20260913145824_vault_social_token_refresh: record of the migration applied to production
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

create or replace function public.refresh_social_credentials(
  p_platform text, p_access_token text, p_refresh_token text, p_expires_at timestamptz
) returns void
language plpgsql security definer set search_path = ''
as $$
declare access_id uuid; refresh_id uuid;
begin
  select access_token_secret_id, refresh_token_secret_id into access_id, refresh_id
  from public.social_media_settings where platform = p_platform and enabled = true for update;
  if access_id is null or coalesce(btrim(p_access_token), '') = '' then
    raise exception 'connected Vault credential is required';
  end if;
  perform vault.update_secret(access_id, p_access_token, null, null, null);
  if nullif(btrim(coalesce(p_refresh_token, '')), '') is not null then
    if refresh_id is null then
      refresh_id := vault.create_secret(p_refresh_token,
        'social_' || p_platform || '_refresh_' || gen_random_uuid()::text,
        'OAuth refresh token for Elevate-owned ' || p_platform, null);
    else
      perform vault.update_secret(refresh_id, p_refresh_token, null, null, null);
    end if;
  end if;
  update public.social_media_settings set
    access_token = null, refresh_token = null,
    refresh_token_secret_id = refresh_id, expires_at = p_expires_at,
    refresh_status = 'refreshed', updated_at = now()
  where platform = p_platform;
end $$;

revoke all on function public.refresh_social_credentials(text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.refresh_social_credentials(text,text,text,timestamptz) to service_role;
