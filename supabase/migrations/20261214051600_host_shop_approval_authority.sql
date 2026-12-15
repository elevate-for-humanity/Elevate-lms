-- Keep the existing projection and grants. Only the linked approval
-- predicate changes. No application, membership or enrollment is rewritten.
CREATE OR REPLACE FUNCTION public.sync_linked_host_shop_application_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE pid uuid; p public.partners%rowtype; missing jsonb; types text[];
BEGIN
  -- Only trusted server-side writes may propagate administrative approval.
  IF current_user NOT IN ('postgres','supabase_admin','service_role') THEN RETURN COALESCE(NEW,OLD); END IF;
  IF TG_TABLE_NAME='partners' THEN pid:=NEW.id;
  ELSIF TG_TABLE_NAME='partner_documents' THEN pid:=COALESCE(NEW.partner_id,OLD.partner_id);
  ELSE
    IF NEW.status='approved' AND EXISTS (
      SELECT 1 FROM public.profiles reviewer
      WHERE reviewer.id::text=NEW.approved_by
        AND reviewer.role IN ('admin','super_admin','staff')
    ) THEN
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
    -- A signed application is separate from a countersigned MOU.
    UNION ALL SELECT 7,'authorized_signature_and_acknowledgements'
    WHERE NOT COALESCE(p.mou_acknowledged,false) OR (
      NOT COALESCE(p.mou_signed,false) AND NOT EXISTS (
        SELECT 1 FROM public.host_shop_applications a
        WHERE a.id=p.partner_application_id AND lower(a.email)=lower(p.contact_email)
          AND a.intake->>'source'='universal-host-site-multipart-application'
          AND a.intake->'acknowledgements'='{"mou":true,"verificationConsent":true,"signatureCertification":true}'::jsonb
          AND nullif(btrim(a.intake#>>'{authorizedSigner,name}'),'') IS NOT NULL
          AND nullif(btrim(a.intake#>>'{authorizedSigner,signedAt}'),'') IS NOT NULL
      )
    )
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
  -- Only the staff decision on the application can establish approval.
  -- Partner edits and document uploads only refresh the requirements.
  RETURN COALESCE(NEW,OLD);
END
$function$;
revoke all on function public.sync_linked_host_shop_application_v1() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION directory_private.list_public_host_shops()
 RETURNS TABLE(id uuid, public_slug text, display_name character varying, description text, logo_url text, flyer_url text, website_url text, website character varying, phone character varying, address_line1 character varying, address_line2 character varying, city character varying, state character varying, zip character varying, programs jsonb, featured boolean, display_order integer, public_profile_published_at timestamp with time zone, media_gallery jsonb, video_url text, source_url text, google_maps_url text, media_verified_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select
    p.id,
    p.public_slug,
    coalesce(p.dba, p.shop_name::varchar, p.name)::varchar as display_name,
    p.description,
    p.logo_url,
    p.flyer_url,
    p.website_url,
    p.website,
    p.phone,
    p.address_line1,
    p.address_line2,
    p.city,
    p.state,
    p.zip,
    p.programs,
    p.featured,
    p.display_order,
    p.public_profile_published_at,
    p.media_gallery,
    p.video_url,
    p.source_url,
    p.google_maps_url,
    p.media_verified_at
  from public.partners p
  where p.approval_status = 'approved'
    and p.status = 'active'
    and p.is_active is not false
    and p.public_slug is not null
    and exists (
      select 1
      from public.host_shop_partnerships hp
      join public.shops s
        on s.id = hp.shop_id
       and s.partner_id = p.id
       and s.active = true
      where hp.partner_id = p.id
        and hp.status = 'active'
        -- Legacy agreements may predate applications. When an application
        -- is linked, a system-generated decision cannot authorize listing.
        and (hp.application_id is null or exists (
          select 1 from public.host_shop_applications a
          where a.id = hp.application_id and a.status = 'approved'
            and nullif(btrim(a.approved_by), '') is not null
            and lower(btrim(a.approved_by)) <> 'system_verification'
        ))
        and hp.portal_access_enabled = true
        and hp.directory_listing = true
    );
$function$;
revoke all on function directory_private.list_public_host_shops() from public;
grant execute on function directory_private.list_public_host_shops() to anon, authenticated, service_role;
