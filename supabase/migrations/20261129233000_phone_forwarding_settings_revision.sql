-- Forwarding verification binds an activation receipt to the exact
-- forwarding settings it verified. Before this migration the readiness
-- probe compared the receipt's write time against
-- communication_extensions.updated_at, but presence heartbeats advance
-- updated_at on every write, so a valid receipt read as stale forever —
-- and a receipt stamped after a settings change could "verify" settings
-- it never read back.
--
-- forwarding_settings_changed_at moves ONLY when the forwarding fields
-- themselves change (admin_external_fallback / external_fallback_number),
-- maintained by a trigger so every writer (Admin actions, the LMS phone
-- route, direct SQL) advances it identically. Presence heartbeats,
-- ring-mode changes, and disconnects never touch those fields, so they
-- never move the revision. The PBX configure script records the revision
-- it rendered into phone_systems.forwarding_activation_settings_changed_at
-- alongside the readback receipt, and the readiness probe accepts the
-- receipt only when the two revisions are the same instant.

alter table public.communication_extensions
  add column if not exists forwarding_settings_changed_at timestamptz;

alter table public.phone_systems
  add column if not exists forwarding_activation_settings_changed_at timestamptz;

create or replace function public.mark_forwarding_settings_changed()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if new.admin_external_fallback or new.external_fallback_number is not null then
      new.forwarding_settings_changed_at := now();
    end if;
  elsif new.admin_external_fallback is distinct from old.admin_external_fallback
     or new.external_fallback_number is distinct from old.external_fallback_number then
    new.forwarding_settings_changed_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists communication_extensions_forwarding_settings_changed
  on public.communication_extensions;
create trigger communication_extensions_forwarding_settings_changed
  before insert or update on public.communication_extensions
  for each row execute function public.mark_forwarding_settings_changed();
