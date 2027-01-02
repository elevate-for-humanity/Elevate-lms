-- Scope organization administrators to RTI entries belonging to organizations
-- where they hold an active org_owner/org_admin membership. Platform sponsor
-- staff retain sponsor-wide review; assigned instructors remain program-scoped.
CREATE OR REPLACE FUNCTION public.verify_apprenticeship_rti_entry(p_entry_id uuid, p_minutes_verified integer, p_decision text, p_notes text DEFAULT NULL::text)
 RETURNS apprenticeship_rti_entries
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'public', 'rpc_private'
AS $function$SELECT rpc_private.verify_apprenticeship_rti_entry($1, $2, $3, $4)$function$;

REVOKE ALL ON FUNCTION public.verify_apprenticeship_rti_entry(uuid,integer,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_apprenticeship_rti_entry(uuid,integer,text,text) TO authenticated, service_role;
