-- 20261111061556_synchronize_linked_host_shop_application_state: record of the migration applied to production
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


CREATE OR REPLACE FUNCTION public.sync_linked_host_shop_application_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE pid uuid; p public.partners%rowtype; missing jsonb; types text[];
BEGIN
  -- Only trusted server-side writes may propagate administrative approval.
  IF current_user NOT IN ('postgres','supabase_admin','service_role') THEN RETURN COALESCE(NEW,OLD); END IF;
  IF TG_TABLE_NAME='partners' THEN pid:=NEW.id;
  ELSIF TG_TABLE_NAME='partner_documents' THEN pid:=COALESCE(NEW.partner_id,OLD.partner_id);
  ELSE
    IF NEW.status='approved' AND NEW.approved_by IS NOT NULL THEN
      UPDATE public.partners SET approval_status='approved',
        approved_at=COALESCE(approved_at,NEW.approved_at,now()),updated_at=now()
      WHERE partner_application_id=NEW.id
        AND COALESCE(approval_status,'pending') IN ('pending','reviewed')
        AND COALESCE(status,'') NOT IN ('archived','inactive','suspended')
        AND COALESCE(account_status,'') NOT IN ('archived','suspended');
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO p FROM public.partners WHERE id=pid;
  IF NOT FOUND OR p.partner_application_id IS NULL THEN RETURN COALESCE(NEW,OLD); END IF;
  SELECT COALESCE(array_agg(DISTINCT document_type),ARRAY[]::text[]) INTO types
    FROM public.partner_documents WHERE partner_id=pid
      AND status IN ('accepted','pending','uploaded','submitted')
      AND COALESCE(file_url,'')<>'';
  SELECT COALESCE(jsonb_agg(req ORDER BY ord),'[]'::jsonb) INTO missing FROM (
    SELECT 1 ord,'business_license'::text req WHERE NOT types && ARRAY['business_license','barbershop_license','salon_license']
    UNION ALL SELECT 2,'supervisor_information' WHERE COALESCE(p.supervisor_name,'')='' OR COALESCE(p.supervisor_license_number,'')='' OR COALESCE(p.supervisor_years_licensed,0)<=0
    UNION ALL SELECT 3,'liability_insurance' WHERE NOT 'liability_insurance'=ANY(types)
    UNION ALL SELECT 4,'workers_compensation_or_exemption' WHERE NOT types && ARRAY['workers_comp','workers_comp_exemption']
    UNION ALL SELECT 5,'supervisor_license' WHERE NOT 'supervisor_license'=ANY(types)
    UNION ALL SELECT 6,'ein_or_w9' WHERE NOT types && ARRAY['ein_letter','w9','w_9']
    UNION ALL SELECT 7,'authorized_signature_and_acknowledgements' WHERE NOT COALESCE(p.mou_signed,false) OR NOT COALESCE(p.mou_acknowledged,false)
  ) x;
  UPDATE public.host_shop_applications a SET
    intake=COALESCE(a.intake,'{}'::jsonb) || jsonb_build_object(
      'initial_missingRequirements',COALESCE(a.intake->'initial_missingRequirements',a.intake->'missingRequirements','[]'::jsonb),
      'missingRequirements',missing,
      'requirements_source','linked_partner_fields_and_uploaded_documents',
      'requirements_note','Uploaded evidence is tracked separately from acceptance and administrative approval.'),
    updated_at=now()
  WHERE a.id=p.partner_application_id AND (
    a.intake->'missingRequirements' IS DISTINCT FROM missing OR
    a.intake->>'requirements_source' IS DISTINCT FROM 'linked_partner_fields_and_uploaded_documents');
  IF p.approval_status='approved' AND COALESCE(p.status,'') NOT IN ('archived','inactive','suspended') THEN
    UPDATE public.host_shop_applications SET status='approved',
      approved_at=COALESCE(approved_at,p.approved_at,now()),
      approved_by=COALESCE(approved_by,p.approved_by::text,'system_verification'),updated_at=now()
    WHERE id=p.partner_application_id AND status IN ('drafted','submitted','reviewed');
  END IF;
  RETURN COALESCE(NEW,OLD);
END $$;
REVOKE ALL ON FUNCTION public.sync_linked_host_shop_application_v1() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS sync_linked_host_shop_partner_v1 ON public.partners;
CREATE TRIGGER sync_linked_host_shop_partner_v1 AFTER INSERT OR UPDATE OF approval_status,partner_application_id,supervisor_name,supervisor_license_number,supervisor_years_licensed,mou_signed,mou_acknowledged ON public.partners FOR EACH ROW EXECUTE FUNCTION public.sync_linked_host_shop_application_v1();
DROP TRIGGER IF EXISTS sync_linked_host_shop_application_v1 ON public.host_shop_applications;
CREATE TRIGGER sync_linked_host_shop_application_v1 AFTER INSERT OR UPDATE OF status ON public.host_shop_applications FOR EACH ROW EXECUTE FUNCTION public.sync_linked_host_shop_application_v1();
DROP TRIGGER IF EXISTS sync_linked_host_shop_documents_v1 ON public.partner_documents;
CREATE TRIGGER sync_linked_host_shop_documents_v1 AFTER INSERT OR UPDATE OF status,document_type,file_url OR DELETE ON public.partner_documents FOR EACH ROW EXECUTE FUNCTION public.sync_linked_host_shop_application_v1();
-- Reconcile existing approvals using exact foreign-key links, never fuzzy names/email.
UPDATE public.host_shop_applications SET status=status WHERE status='approved' AND approved_by IS NOT NULL;
UPDATE public.partners SET partner_application_id=partner_application_id WHERE partner_application_id IS NOT NULL;
