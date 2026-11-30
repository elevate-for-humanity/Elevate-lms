-- Administrator cell forwarding follows the phone system's configured
-- administrator extension (phone_systems.admin_extension — '100' in
-- production), not a hardcoded extension '0'. The remaining guards are
-- unchanged: the approved destination number only, the platform
-- (non-tenant) system only, and a valid administrator extension shape.
create or replace function public.enforce_admin_cell_forwarding()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.admin_external_fallback or new.external_fallback_number is not null then
    if not (
      new.admin_external_fallback
      and new.external_fallback_number is not distinct from '+13179562748'
      and exists (
        select 1 from public.communication_workspaces w
        join public.phone_systems s on s.id = w.phone_system_id
        where w.id = new.workspace_id
          and s.tenant_id is null
          and s.admin_extension is not null
          and s.admin_extension ~ '^(0|[1-9][0-9]{2})$'
          and new.extension = s.admin_extension
      )
    ) then
      raise exception 'Cell-phone forwarding is disabled for this extension'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.enforce_admin_cell_forwarding() from public, anon, authenticated;

-- PBX activation receipt for administrator forwarding. Written by the
-- phone configuration run (scripts/gcp/configure-owned-voicemail.py)
-- only after it renders the operator route from the saved settings and
-- reads the live dialplan back; read by the readiness probe so the
-- dashboard shows verified forwarding status instead of a saved flag.
alter table public.phone_systems
  add column if not exists forwarding_activation_state text,
  add column if not exists forwarding_activation_admin_extension text,
  add column if not exists forwarding_activation_cellular boolean,
  add column if not exists forwarding_activation_verified_at timestamptz;
