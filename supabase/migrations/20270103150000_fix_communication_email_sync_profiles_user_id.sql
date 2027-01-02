-- public.communication_email_sync_user_trigger() is bound to four tables:
-- public.profiles (keyed by id) and public.user_roles, public.partner_users
-- and public.shop_staff (all keyed by user_id). Its body picked the key
-- through
--   case when tg_table_name = 'profiles' then new.id else new.user_id end
-- and tested a user_id change with
--   tg_op = 'UPDATE' and tg_table_name <> 'profiles' and old.user_id ...
-- PL/pgSQL resolves every record-field reference in a statement when the
-- statement is planned, before any CASE or AND branch is chosen, so on
-- profiles rows -- which have no user_id column -- the first PERFORM raises
-- 42703 (record "new" has no field "user_id"). The trigger
-- communication_email_profiles_sync fires on INSERT and on UPDATE OF role,
-- full_name, first_name, last_name, email, tenant_id, program_holder_id,
-- is_active and status, so any production write touching those profiles
-- columns raises. Verified live Jan 2, 2027 with rolled-back probes: an
-- UPDATE of full_name fails with the 42703 above (CONTEXT pins the CASE
-- PERFORM, function line 7), while an UPDATE of a non-trigger column and a
-- user_roles UPDATE both succeed.
-- Fix at the root: branch on tg_table_name first, so a statement that can
-- execute for a profiles row never names user_id, and a statement that can
-- execute for the user_id-keyed tables never mixes in the profiles id form.
-- Provisioning semantics are unchanged: profiles rows provision by id, the
-- other three tables by user_id, and a user_id change on UPDATE still
-- re-provisions the previous user_id. No trigger definitions change, and
-- CREATE OR REPLACE preserves the function's existing grants.
CREATE OR REPLACE FUNCTION public.communication_email_sync_user_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
begin
  if tg_table_name = 'profiles' then
    if tg_op = 'DELETE' then
      perform public.communication_email_provision_user(old.id);
      return old;
    end if;
    perform public.communication_email_provision_user(new.id);
    return new;
  end if;

  if tg_op = 'DELETE' then
    perform public.communication_email_provision_user(old.user_id);
    return old;
  end if;
  perform public.communication_email_provision_user(new.user_id);
  if tg_op = 'UPDATE' and old.user_id is distinct from new.user_id then
    perform public.communication_email_provision_user(old.user_id);
  end if;
  return new;
end;
$function$;
