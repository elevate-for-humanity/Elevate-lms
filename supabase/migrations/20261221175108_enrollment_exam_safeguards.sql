-- Enrollment-based certification selection. Additive; no progress/result/voucher backfill.
CREATE SCHEMA IF NOT EXISTS exam_security;
REVOKE ALL ON SCHEMA exam_security FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.exam_course_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id uuid NOT NULL,
  course_id uuid NOT NULL REFERENCES public.courses(id),
  credential_id uuid NOT NULL REFERENCES public.credential_registry(id),
  source_version text NOT NULL CHECK(length(trim(source_version))>0),
  provider text NOT NULL,
  exam_code text NOT NULL,
  exam_version text NOT NULL,
  language text NOT NULL,
  exam_name text NOT NULL,
  delivery_channel text NOT NULL DEFAULT 'CATC',
  country text NOT NULL DEFAULT 'US',
  official_source text NOT NULL CHECK (official_source LIKE 'https://%'),
  reviewed_at timestamptz NOT NULL,
  active boolean NOT NULL DEFAULT false,
  allow_external boolean NOT NULL DEFAULT false,
  requires_voucher boolean NOT NULL DEFAULT true,
  UNIQUE(course_id, source_version, provider, exam_code, exam_version, language)
);
CREATE TABLE IF NOT EXISTS public.exam_voucher_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  vendor_sku text NOT NULL,
  exam_keys text[] NOT NULL CHECK (cardinality(exam_keys)>0),
  delivery_channel text NOT NULL,
  country text NOT NULL,
  product_kind text NOT NULL CHECK(product_kind='exam_only'),
  includes_retake boolean NOT NULL DEFAULT false CHECK (includes_retake=false),
  retail_amount_cents bigint NOT NULL CHECK(retail_amount_cents>0),
  official_source text NOT NULL CHECK(official_source LIKE 'https://%'),
  reviewed_at timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  active boolean NOT NULL DEFAULT false,
  UNIQUE(provider,vendor_sku,delivery_channel,country,reviewed_at)
);
CREATE TABLE IF NOT EXISTS public.exam_selections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES auth.users(id),
  payer_id uuid NOT NULL REFERENCES auth.users(id),
  enrollment_id uuid REFERENCES public.program_enrollments(id),
  target_id uuid NOT NULL REFERENCES public.exam_course_targets(id),
  product_id uuid REFERENCES public.exam_voucher_products(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '2 hours',
  billing_invoice_id uuid REFERENCES public.billing_invoices(id),
  UNIQUE(billing_invoice_id,student_id,target_id)
);
ALTER TABLE public.exam_course_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_voucher_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_selections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.exam_course_targets,public.exam_voucher_products,public.exam_selections FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.exam_course_targets,public.exam_voucher_products,public.exam_selections TO service_role;
CREATE INDEX IF NOT EXISTS exam_selections_student_idx ON public.exam_selections(student_id);
CREATE INDEX IF NOT EXISTS exam_selections_payer_idx ON public.exam_selections(payer_id);

CREATE TABLE IF NOT EXISTS exam_security.installation (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), cutover timestamptz NOT NULL DEFAULT now(),
 enforcement_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO exam_security.installation(id) VALUES(true) ON CONFLICT DO NOTHING;
REVOKE ALL ON exam_security.installation FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION exam_security.validate_selection(p_id uuid, p_product_required boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.exam_selections%rowtype; t public.exam_course_targets%rowtype;
 c public.courses%rowtype; e public.program_enrollments%rowtype; p public.exam_voucher_products%rowtype;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM exam_security.installation WHERE id AND enforcement_enabled) THEN RAISE EXCEPTION 'EXAM_VALIDATION_NOT_ACTIVE'; END IF;
 SELECT * INTO s FROM public.exam_selections WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_SELECTION_NOT_FOUND'; END IF;
 IF s.billing_invoice_id IS NULL AND s.expires_at<=now() AND NOT EXISTS(SELECT 1 FROM public.certiport_exam_requests r WHERE r.selection_id=s.id AND r.user_id=s.student_id AND r.status='voucher_assigned' AND nullif(r.voucher_code,'') IS NOT NULL AND (r.voucher_evidence->>'expires_at')::timestamptz>now()) THEN RAISE EXCEPTION 'EXAM_SELECTION_EXPIRED'; END IF;
 SELECT * INTO t FROM public.exam_course_targets WHERE id=s.target_id FOR SHARE;
 IF NOT FOUND OR NOT t.active OR t.reviewed_at>now() THEN RAISE EXCEPTION 'EXAM_TARGET_UNVERIFIED'; END IF;
 SELECT * INTO c FROM public.courses WHERE id=t.course_id FOR SHARE;
 IF NOT FOUND OR c.status::text IS DISTINCT FROM 'published' OR c.program_id IS DISTINCT FROM t.program_id
   OR coalesce(c.metadata->>'sourceVersion','') IS DISTINCT FROM t.source_version
   OR c.metadata ? 'ownerWithdrawal' THEN RAISE EXCEPTION 'EXAM_COURSE_CHANGED'; END IF;
 PERFORM 1 FROM public.credential_registry WHERE id=t.credential_id AND is_active AND requires_exam
   AND coalesce(metadata->'exam_identities','[]'::jsonb) @> jsonb_build_array(jsonb_build_object(
     'provider',t.provider,'code',t.exam_code,'version',t.exam_version,'language',t.language,'name',t.exam_name)) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_CREDENTIAL_UNVERIFIED'; END IF;
 PERFORM 1 FROM auth.users WHERE id=s.student_id AND email_confirmed_at IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_IDENTITY_UNVERIFIED'; END IF;
 IF s.enrollment_id IS NULL THEN
   IF NOT t.allow_external OR EXISTS(SELECT 1 FROM public.program_enrollments
       WHERE user_id=s.student_id OR student_id=s.student_id) THEN RAISE EXCEPTION 'EXAM_ENROLLMENT_REQUIRED'; END IF;
 ELSE
   SELECT * INTO e FROM public.program_enrollments WHERE id=s.enrollment_id FOR SHARE;
   IF NOT FOUND OR (e.user_id IS NULL AND e.student_id IS NULL)
     OR (e.user_id IS NOT NULL AND e.user_id<>s.student_id)
     OR (e.student_id IS NOT NULL AND e.student_id<>s.student_id)
     OR e.status IS NULL OR e.status NOT IN ('active','enrolled','in_progress','confirmed','completed')
     OR e.program_id IS DISTINCT FROM t.program_id OR e.course_id IS DISTINCT FROM t.course_id
     THEN RAISE EXCEPTION 'EXAM_ENROLLMENT_MISMATCH'; END IF;
   PERFORM 1 FROM public.program_credentials WHERE program_id=e.program_id AND credential_id=t.credential_id FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_PROGRAM_CREDENTIAL_MISMATCH'; END IF;
 END IF;
 IF p_product_required THEN
   SELECT * INTO p FROM public.exam_voucher_products WHERE id=s.product_id FOR SHARE;
   IF NOT FOUND OR p.reviewed_at>now()
     OR ((NOT p.active OR p.valid_until<=now()) AND NOT (
       EXISTS(SELECT 1 FROM public.billing_invoices bi WHERE bi.id=s.billing_invoice_id AND bi.status='paid')
       OR EXISTS(SELECT 1 FROM public.certiport_exam_requests r WHERE r.selection_id=s.id AND r.user_id=s.student_id
         AND r.status='voucher_assigned' AND nullif(r.voucher_code,'') IS NOT NULL AND (r.voucher_evidence->>'expires_at')::timestamptz>now())
     ))
     OR p.provider<>t.provider OR p.delivery_channel<>t.delivery_channel OR p.country<>t.country OR p.product_kind<>'exam_only' OR p.includes_retake
     OR nullif(trim(p.vendor_sku),'') IS NULL
     OR NOT coalesce((t.exam_code||':'||t.exam_version||':'||t.language)=ANY(p.exam_keys),false)
     THEN RAISE EXCEPTION 'EXAM_PRODUCT_UNVERIFIED'; END IF;
 END IF;
 RETURN jsonb_build_object('id',s.id,'student_id',s.student_id,'payer_id',s.payer_id,
   'enrollment_id',s.enrollment_id,'course_id',t.course_id,'program_id',t.program_id,
   'credential_id',t.credential_id,'provider',t.provider,'exam_code',t.exam_code,
   'exam_name',t.exam_name,'exam_version',t.exam_version,'language',t.language,
   'payment_path',CASE WHEN s.enrollment_id IS NULL OR regexp_replace(upper(coalesce(e.funding_source,'SELF_PAY')),'[^A-Z0-9]','','g')='SELFPAY' THEN 'self_pay' ELSE 'funded_review' END,
   'product_id',s.product_id,'amount_cents',p.retail_amount_cents,'requires_voucher',t.requires_voucher);
END $$;

CREATE OR REPLACE FUNCTION public.prepare_exam_selection(p_student_id uuid,p_target_id uuid,p_enrollment_id uuid DEFAULT NULL,p_product_id uuid DEFAULT NULL,p_payer_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.exam_selections%rowtype; result jsonb;
BEGIN
 INSERT INTO public.exam_selections(student_id,payer_id,enrollment_id,target_id,product_id)
 VALUES(p_student_id,coalesce(p_payer_id,p_student_id),p_enrollment_id,p_target_id,p_product_id) RETURNING * INTO s;
 result:=exam_security.validate_selection(s.id,p_product_id IS NOT NULL);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.prepare_exam_selection(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_exam_selection(uuid,uuid,uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION exam_security.immutable_selection() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF (NEW.student_id,NEW.payer_id,NEW.enrollment_id,NEW.target_id,NEW.product_id,NEW.created_at,NEW.expires_at)
   IS DISTINCT FROM (OLD.student_id,OLD.payer_id,OLD.enrollment_id,OLD.target_id,OLD.product_id,OLD.created_at,OLD.expires_at)
 OR (OLD.billing_invoice_id IS NOT NULL AND NEW.billing_invoice_id IS DISTINCT FROM OLD.billing_invoice_id)
 THEN RAISE EXCEPTION 'EXAM_SELECTION_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_exam_selection BEFORE UPDATE ON public.exam_selections FOR EACH ROW EXECUTE FUNCTION exam_security.immutable_selection();

CREATE OR REPLACE FUNCTION public.validate_exam_checkout(p_ids uuid[],p_payer_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i uuid; v jsonb; first_exam jsonb; total bigint:=0; seen uuid[]:='{}';
BEGIN
 IF cardinality(p_ids) IS NULL OR cardinality(p_ids)<1 OR cardinality(p_ids)>100
 OR cardinality(p_ids)<>(SELECT count(DISTINCT x) FROM unnest(p_ids) x) THEN RAISE EXCEPTION 'EXAM_ROSTER_REQUIRED'; END IF;
 -- Stable lock order across group retries prevents reversed-roster deadlocks.
 FOR i IN SELECT x FROM unnest(p_ids) x ORDER BY x LOOP
   v:=exam_security.validate_selection(i,true);
   IF v->>'payment_path' IS DISTINCT FROM 'self_pay' THEN RAISE EXCEPTION 'EXAM_FUNDED_PAYMENT_REQUIRES_REVIEW'; END IF;
   IF (v->>'payer_id')::uuid IS DISTINCT FROM p_payer_id THEN RAISE EXCEPTION 'EXAM_PAYER_MISMATCH'; END IF;
   IF (v->>'student_id')::uuid=ANY(seen) THEN RAISE EXCEPTION 'EXAM_ROSTER_DUPLICATE_STUDENT'; END IF;
   seen:=array_append(seen,(v->>'student_id')::uuid);
   IF first_exam IS NULL THEN first_exam:=v;
   ELSIF (v->>'provider',v->>'exam_code',v->>'exam_version',v->>'language',v->>'product_id') IS DISTINCT FROM
      (first_exam->>'provider',first_exam->>'exam_code',first_exam->>'exam_version',first_exam->>'language',first_exam->>'product_id')
      THEN RAISE EXCEPTION 'EXAM_ROSTER_MIXED_EXAMS'; END IF;
   total:=total+(v->>'amount_cents')::bigint;
 END LOOP;
 RETURN first_exam||jsonb_build_object('total_cents',total,'participant_count',cardinality(p_ids),'selection_ids',to_jsonb(p_ids));
END $$;
REVOKE ALL ON FUNCTION public.validate_exam_checkout(uuid[],uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.validate_exam_checkout(uuid[],uuid) TO service_role;


CREATE OR REPLACE FUNCTION exam_security.guard_testing_invoice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ids uuid[]; payer uuid; v jsonb; i uuid; linked uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM exam_security.installation WHERE id AND enforcement_enabled) THEN RETURN NEW; END IF;
 IF NEW.fulfillment_type IS DISTINCT FROM 'testing_booking' THEN
   IF TG_OP='UPDATE' AND OLD.fulfillment_type='testing_booking' THEN RAISE EXCEPTION 'EXAM_INVOICE_IMMUTABLE'; END IF;
   RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND OLD.fulfillment_payload ? 'selection_ids'
 AND (NEW.fulfillment_payload,NEW.total_cents,NEW.customer_external_key,NEW.customer_email) IS DISTINCT FROM
     (OLD.fulfillment_payload,OLD.total_cents,OLD.customer_external_key,OLD.customer_email)
 THEN RAISE EXCEPTION 'EXAM_INVOICE_IMMUTABLE'; END IF;
 IF TG_OP='UPDATE' AND OLD.created_at<(SELECT cutover FROM exam_security.installation WHERE id)
    AND NEW.fulfillment_payload IS NOT DISTINCT FROM OLD.fulfillment_payload AND NEW.total_cents IS NOT DISTINCT FROM OLD.total_cents
    AND NEW.customer_external_key IS NOT DISTINCT FROM OLD.customer_external_key AND NEW.customer_email IS NOT DISTINCT FROM OLD.customer_email
    THEN RETURN NEW; END IF;
 -- Always retain verified payment evidence; stale eligibility is stopped at fulfillment.
 IF TG_OP='UPDATE' AND NEW.status='paid' AND NEW.fulfillment_payload IS NOT DISTINCT FROM OLD.fulfillment_payload
    AND NEW.total_cents IS NOT DISTINCT FROM OLD.total_cents AND NEW.customer_external_key IS NOT DISTINCT FROM OLD.customer_external_key
    AND NEW.customer_email IS NOT DISTINCT FROM OLD.customer_email THEN RETURN NEW; END IF;
 -- Preserve pre-cutover settled evidence and fulfillment; no historical rewrite.
 IF TG_OP='UPDATE' AND OLD.status='paid' AND NEW.fulfillment_payload IS NOT DISTINCT FROM OLD.fulfillment_payload
    AND NEW.total_cents IS NOT DISTINCT FROM OLD.total_cents THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.fulfillment_payload IS NOT DISTINCT FROM OLD.fulfillment_payload
    AND NEW.total_cents IS NOT DISTINCT FROM OLD.total_cents AND NEW.status=OLD.status
    AND OLD.provider_invoice_id IS NOT NULL THEN RETURN NEW; END IF;
 ids:=ARRAY(SELECT jsonb_array_elements_text(NEW.fulfillment_payload->'selection_ids')::uuid);
 payer:=nullif(NEW.fulfillment_payload->>'payer_id','')::uuid;
 v:=public.validate_exam_checkout(ids,payer);
 IF NEW.customer_external_key IS DISTINCT FROM 'user:'||payer::text
 OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=payer AND lower(email)=lower(NEW.customer_email) AND email_confirmed_at IS NOT NULL)
 OR NEW.total_cents IS DISTINCT FROM (v->>'total_cents')::bigint
 OR NEW.fulfillment_payload->>'exam_type' IS DISTINCT FROM v->>'provider'
 OR NEW.fulfillment_payload->>'exam_name' IS DISTINCT FROM v->>'exam_name'
 OR (NEW.fulfillment_payload->>'participant_count')::integer IS DISTINCT FROM cardinality(ids)
 OR coalesce((NEW.fulfillment_payload->>'add_on')::boolean,false)
 THEN RAISE EXCEPTION 'EXAM_INVOICE_SELECTION_MISMATCH'; END IF;
 FOREACH i IN ARRAY ids LOOP
   SELECT billing_invoice_id INTO linked FROM public.exam_selections WHERE id=i;
   IF linked IS NOT NULL AND linked<>NEW.id THEN RAISE EXCEPTION 'EXAM_SELECTION_ALREADY_BILLED'; END IF;
   UPDATE public.exam_selections SET billing_invoice_id=NEW.id WHERE id=i AND billing_invoice_id IS NULL;
 END LOOP;
 RETURN NEW;
END $$;
-- Deferred FK permits the reservation trigger to bind the new invoice atomically.
ALTER TABLE public.exam_selections DROP CONSTRAINT IF EXISTS exam_selections_billing_invoice_id_fkey;
ALTER TABLE public.exam_selections ADD CONSTRAINT exam_selections_billing_invoice_id_fkey FOREIGN KEY(billing_invoice_id) REFERENCES public.billing_invoices(id) DEFERRABLE INITIALLY DEFERRED;
CREATE TRIGGER guard_testing_invoice BEFORE INSERT OR UPDATE ON public.billing_invoices FOR EACH ROW EXECUTE FUNCTION exam_security.guard_testing_invoice();

-- Request/assignment and schedule tables may be absent in isolated QA; production
-- dependencies are mandatory and must be reconciled by preflight, never fabricated.
ALTER TABLE public.certiport_exam_requests ADD COLUMN IF NOT EXISTS selection_id uuid REFERENCES public.exam_selections(id);
ALTER TABLE public.certiport_exam_requests ADD COLUMN IF NOT EXISTS enrollment_id uuid REFERENCES public.program_enrollments(id);
ALTER TABLE public.certiport_exam_requests ADD COLUMN IF NOT EXISTS voucher_evidence jsonb;
ALTER TABLE public.certiport_exam_requests ADD COLUMN IF NOT EXISTS funding_authorization_id uuid REFERENCES public.exam_funding_authorizations(id);
CREATE UNIQUE INDEX IF NOT EXISTS one_exam_funding_authorization_voucher ON public.certiport_exam_requests(funding_authorization_id) WHERE funding_authorization_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS one_voucher_per_exam_selection ON public.certiport_exam_requests(selection_id) WHERE selection_id IS NOT NULL AND nullif(voucher_code,'') IS NOT NULL;
ALTER TABLE public.exam_authorizations ADD COLUMN IF NOT EXISTS selection_id uuid REFERENCES public.exam_selections(id);

-- Payment authority is the existing paid billing receipt or explicit staff-approved
-- exam funding record, never a request status, general enrollment funding, or issuer text.
CREATE OR REPLACE FUNCTION exam_security.require_voucher_payment(p_selection_id uuid, v jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.exam_selections%rowtype; f public.exam_funding_authorizations%rowtype;
BEGIN
 SELECT * INTO s FROM public.exam_selections WHERE id=p_selection_id FOR SHARE;
 IF NOT FOUND OR (v->>'id')::uuid IS DISTINCT FROM s.id OR (v->>'amount_cents')::bigint IS NULL
 THEN RAISE EXCEPTION 'EXAM_PAYMENT_EVIDENCE_REQUIRED'; END IF;
 IF v->>'payment_path'='self_pay' THEN
   PERFORM 1 FROM public.billing_invoices bi WHERE bi.id=s.billing_invoice_id AND bi.status='paid'
     AND bi.paid_at IS NOT NULL AND nullif(trim(bi.provider_invoice_id),'') IS NOT NULL
     AND upper(bi.currency)='USD' AND bi.fulfillment_type='testing_booking'
     AND bi.customer_external_key='user:'||s.payer_id::text
     AND bi.fulfillment_payload->>'payer_id'=s.payer_id::text
     AND bi.fulfillment_payload->'selection_ids' @> jsonb_build_array(s.id::text)
     AND bi.fulfillment_payload->>'exam_type'=v->>'provider'
     AND bi.fulfillment_payload->>'exam_name'=v->>'exam_name'
     AND bi.total_cents >= (v->>'amount_cents')::bigint FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_PAYMENT_EVIDENCE_REQUIRED'; END IF;
   RETURN NULL;
 END IF;
 IF v->>'payment_path' IS DISTINCT FROM 'funded_review' THEN RAISE EXCEPTION 'EXAM_PAYMENT_EVIDENCE_REQUIRED'; END IF;
 -- No credential-attempt ID exists on the verified selection. Only a general
 -- learner/program/credential authorization can be safely matched; a more recent
 -- denial or pending decision must not be bypassed by an older approval.
 SELECT * INTO f FROM public.exam_funding_authorizations
 WHERE learner_id=s.student_id AND credential_id=(v->>'credential_id')::uuid
 AND program_id=(v->>'program_id')::uuid AND credential_attempt_id IS NULL
 ORDER BY updated_at DESC NULLS LAST,id DESC LIMIT 1 FOR UPDATE;
 IF NOT FOUND OR f.funding_source IS NULL OR f.funding_source NOT IN ('elevate','grant','employer','partner','scholarship')
 OR f.funding_status IS DISTINCT FROM 'approved' OR f.funding_approved_by IS NULL OR f.funding_approved_at IS NULL
 OR f.funding_approved_at>now() OR f.funded_amount_cents IS NULL
 OR f.funded_amount_cents < (v->>'amount_cents')::bigint
 THEN RAISE EXCEPTION 'EXAM_FUNDING_APPROVAL_REQUIRED'; END IF;
 RETURN f.id;
END $$;

CREATE OR REPLACE FUNCTION exam_security.guard_certification_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb; funding_id uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM exam_security.installation WHERE id AND enforcement_enabled) THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 IF TG_OP='DELETE' THEN
   IF nullif(OLD.voucher_code,'') IS NOT NULL THEN RAISE EXCEPTION 'EXAM_VOUCHER_REASSIGNMENT_FORBIDDEN'; END IF;
   RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND OLD.status IN ('cancelled','completed') AND NEW.status IS DISTINCT FROM OLD.status
 THEN RAISE EXCEPTION 'EXAM_VOUCHER_STATUS_INVALID'; END IF;
 IF NEW.status IS NULL OR NEW.status NOT IN ('pending','paid','voucher_assigned','completed','cancelled') THEN RAISE EXCEPTION 'EXAM_REQUEST_STATUS_REQUIRED'; END IF;
 IF TG_OP='UPDATE' AND OLD.voucher_code IS NOT NULL AND OLD.voucher_code<>'' THEN
   IF NEW.voucher_code IS DISTINCT FROM OLD.voucher_code OR NEW.voucher_evidence IS DISTINCT FROM OLD.voucher_evidence OR
      NEW.funding_authorization_id IS DISTINCT FROM OLD.funding_authorization_id OR
      (NEW.user_id,NEW.exam_code,NEW.course_id,NEW.enrollment_id,NEW.selection_id) IS DISTINCT FROM
      (OLD.user_id,OLD.exam_code,OLD.course_id,OLD.enrollment_id,OLD.selection_id)
      THEN RAISE EXCEPTION 'EXAM_VOUCHER_REASSIGNMENT_FORBIDDEN'; END IF;
   IF NEW.status IS DISTINCT FROM OLD.status AND (OLD.status IS DISTINCT FROM 'voucher_assigned' OR NEW.status NOT IN ('completed','cancelled'))
   THEN RAISE EXCEPTION 'EXAM_VOUCHER_STATUS_INVALID'; END IF;
   RETURN NEW;
 END IF;
 v:=exam_security.validate_selection(NEW.selection_id,NEW.status IN ('paid','voucher_assigned') OR nullif(NEW.voucher_code,'') IS NOT NULL);
 IF NEW.user_id IS DISTINCT FROM (v->>'student_id')::uuid
 OR NEW.course_id IS DISTINCT FROM (v->>'course_id')::uuid
 OR NEW.enrollment_id IS DISTINCT FROM (v->>'enrollment_id')::uuid
 OR NEW.exam_code IS DISTINCT FROM v->>'exam_code' OR v->>'provider'<>'certiport'
 THEN RAISE EXCEPTION 'EXAM_REQUEST_SELECTION_MISMATCH'; END IF;
 IF NEW.status='voucher_assigned' AND nullif(trim(NEW.voucher_code),'') IS NULL THEN RAISE EXCEPTION 'EXAM_VOUCHER_EVIDENCE_REQUIRED'; END IF;
 IF TG_OP='UPDATE' AND NEW.status IN ('paid','voucher_assigned') AND (OLD.status IS NULL OR OLD.status NOT IN ('pending','paid'))
 THEN RAISE EXCEPTION 'EXAM_VOUCHER_STATUS_INVALID'; END IF;
 IF NEW.status='paid' THEN
   IF v->>'payment_path' IS DISTINCT FROM 'self_pay' THEN RAISE EXCEPTION 'EXAM_PAYMENT_EVIDENCE_REQUIRED'; END IF;
   PERFORM exam_security.require_voucher_payment(NEW.selection_id,v);
 END IF;
 IF nullif(NEW.voucher_code,'') IS NOT NULL THEN
   IF NEW.status IS DISTINCT FROM 'voucher_assigned' THEN RAISE EXCEPTION 'EXAM_VOUCHER_STATUS_INVALID'; END IF;
   IF NEW.voucher_evidence->>'recipient_user_id' IS DISTINCT FROM NEW.user_id::text
    OR NEW.voucher_evidence->>'unused' IS DISTINCT FROM 'true'
    OR nullif(trim(NEW.voucher_evidence->>'source'),'') IS NULL
    OR nullif(NEW.voucher_evidence->>'verified_by','') IS NULL
    OR (NEW.voucher_evidence->>'verified_at')::timestamptz IS NULL
    OR (NEW.voucher_evidence->>'verified_at')::timestamptz>now()
    OR (NEW.voucher_evidence->>'expires_at')::timestamptz IS NULL
    OR (NEW.voucher_evidence->>'expires_at')::timestamptz<=now()
    THEN RAISE EXCEPTION 'EXAM_VOUCHER_EVIDENCE_REQUIRED'; END IF;
   funding_id:=exam_security.require_voucher_payment(NEW.selection_id,v);
   IF NEW.funding_authorization_id IS NOT NULL AND NEW.funding_authorization_id IS DISTINCT FROM funding_id THEN RAISE EXCEPTION 'EXAM_FUNDING_APPROVAL_REQUIRED'; END IF;
   NEW.funding_authorization_id:=funding_id;
 ELSIF NEW.funding_authorization_id IS NOT NULL THEN RAISE EXCEPTION 'EXAM_FUNDING_APPROVAL_REQUIRED';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_certification_request BEFORE INSERT OR UPDATE OR DELETE ON public.certiport_exam_requests FOR EACH ROW EXECUTE FUNCTION exam_security.guard_certification_request();
CREATE UNIQUE INDEX IF NOT EXISTS one_exam_voucher_recipient ON public.certiport_exam_requests(voucher_code) WHERE voucher_code IS NOT NULL AND voucher_code<>'';

-- The new staff route always fails closed during staged installation. Existing
-- historical writers remain governed by the explicit cutover policy.
CREATE OR REPLACE FUNCTION public.assign_verified_exam_voucher(p_request_id uuid,p_voucher_code text,p_issuer_evidence text,p_expires_at timestamptz,p_verified_by uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.certiport_exam_requests%rowtype;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM exam_security.installation WHERE id AND enforcement_enabled) THEN RAISE EXCEPTION 'EXAM_VALIDATION_NOT_ACTIVE'; END IF;
 IF nullif(trim(p_voucher_code),'') IS NULL OR nullif(trim(p_issuer_evidence),'') IS NULL OR p_expires_at IS NULL OR p_expires_at<=now() OR p_verified_by IS NULL
 THEN RAISE EXCEPTION 'EXAM_VOUCHER_EVIDENCE_REQUIRED'; END IF;
 SELECT * INTO r FROM public.certiport_exam_requests WHERE id=p_request_id FOR UPDATE;
 IF NOT FOUND OR r.status IS NULL OR r.status NOT IN ('pending','paid') OR nullif(r.voucher_code,'') IS NOT NULL
 THEN RAISE EXCEPTION 'EXAM_VOUCHER_STATUS_INVALID'; END IF;
 UPDATE public.certiport_exam_requests SET voucher_code=trim(p_voucher_code),status='voucher_assigned',
 voucher_evidence=jsonb_build_object('recipient_user_id',r.user_id,'unused',true,'expires_at',p_expires_at,'source',trim(p_issuer_evidence),'verified_by',p_verified_by,'verified_at',now())
 WHERE id=r.id;
 RETURN r.id;
END $$;
REVOKE ALL ON FUNCTION public.assign_verified_exam_voucher(uuid,text,text,timestamptz,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assign_verified_exam_voucher(uuid,text,text,timestamptz,uuid) TO service_role;

CREATE OR REPLACE FUNCTION exam_security.guard_exam_schedule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.exam_authorizations%rowtype; v jsonb; funding_id uuid; expected_funding_id uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM exam_security.installation WHERE id AND enforcement_enabled) THEN RETURN NEW; END IF;
 SELECT * INTO a FROM public.exam_authorizations WHERE id=NEW.authorization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_AUTHORIZATION_MISSING'; END IF;
 v:=exam_security.validate_selection(a.selection_id,false);
 IF a.user_id IS DISTINCT FROM (v->>'student_id')::uuid OR a.enrollment_id IS DISTINCT FROM (v->>'enrollment_id')::uuid
 OR a.program_id IS DISTINCT FROM (v->>'program_id')::uuid OR a.credential_id IS DISTINCT FROM (v->>'credential_id')::uuid
 OR NEW.user_id IS DISTINCT FROM a.user_id OR NEW.program_id IS DISTINCT FROM a.program_id
 OR a.status IS NULL OR a.status NOT IN ('authorized','fee_charged') OR a.authorized_at IS NULL
 OR (a.expires_at IS NOT NULL AND a.expires_at<=now()) THEN RAISE EXCEPTION 'EXAM_AUTHORIZATION_SELECTION_MISMATCH'; END IF;
 IF (v->>'requires_voucher')::boolean THEN
   v:=exam_security.validate_selection(a.selection_id,true);
   SELECT funding_authorization_id INTO funding_id FROM public.certiport_exam_requests
   WHERE selection_id=a.selection_id AND user_id=a.user_id AND status='voucher_assigned' AND nullif(voucher_code,'') IS NOT NULL
   AND (voucher_evidence->>'expires_at')::timestamptz>now() FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_VOUCHER_NOT_ASSIGNED'; END IF;
   expected_funding_id:=exam_security.require_voucher_payment(a.selection_id,v);
   IF funding_id IS DISTINCT FROM expected_funding_id THEN RAISE EXCEPTION 'EXAM_FUNDING_APPROVAL_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_exam_schedule BEFORE INSERT OR UPDATE OF authorization_id,user_id,program_id,scheduled_date,scheduled_time ON public.exam_scheduling FOR EACH ROW EXECUTE FUNCTION exam_security.guard_exam_schedule();

CREATE OR REPLACE FUNCTION public.schedule_verified_exam(p_auth_id uuid,p_date date,p_time time DEFAULT NULL,p_center text DEFAULT NULL,p_confirmation text DEFAULT NULL,p_selection_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.exam_authorizations%rowtype; schedule_id uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM exam_security.installation WHERE id AND enforcement_enabled) THEN RAISE EXCEPTION 'EXAM_VALIDATION_NOT_ACTIVE'; END IF;
 IF p_date IS NULL OR p_date<(now() AT TIME ZONE 'America/New_York')::date THEN RAISE EXCEPTION 'EXAM_SCHEDULE_DATE_REQUIRED'; END IF;
 SELECT * INTO a FROM public.exam_authorizations WHERE id=p_auth_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_AUTHORIZATION_MISSING'; END IF;
 IF p_selection_id IS NOT NULL THEN
   IF a.selection_id IS NOT NULL AND a.selection_id<>p_selection_id THEN RAISE EXCEPTION 'EXAM_AUTHORIZATION_SELECTION_IMMUTABLE'; END IF;
   UPDATE public.exam_authorizations SET selection_id=p_selection_id WHERE id=a.id AND selection_id IS NULL;
 END IF;
 IF a.status='scheduled' THEN
   SELECT id INTO schedule_id FROM public.exam_scheduling WHERE authorization_id=a.id AND scheduled_date=p_date
     AND scheduled_time IS NOT DISTINCT FROM p_time AND testing_center IS NOT DISTINCT FROM p_center
     AND confirmation_number IS NOT DISTINCT FROM p_confirmation;
   IF schedule_id IS NOT NULL THEN RETURN schedule_id; END IF;
   RAISE EXCEPTION 'EXAM_ALREADY_SCHEDULED';
 END IF;
 INSERT INTO public.exam_scheduling(authorization_id,user_id,program_id,scheduled_date,scheduled_time,testing_center,confirmation_number)
 VALUES(a.id,a.user_id,a.program_id,p_date,p_time,p_center,p_confirmation) RETURNING id INTO schedule_id;
 UPDATE public.exam_authorizations SET status='scheduled',updated_at=now() WHERE id=a.id;
 RETURN schedule_id;
END $$;
REVOKE ALL ON FUNCTION public.schedule_verified_exam(uuid,date,time,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_verified_exam(uuid,date,time,text,text,uuid) TO service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA exam_security FROM PUBLIC,anon,authenticated;

-- Legacy rows remain readable; authenticated clients cannot fabricate assignment evidence.
REVOKE INSERT,UPDATE,DELETE ON public.certiport_exam_requests,public.exam_scheduling,public.exam_authorizations FROM anon,authenticated;

CREATE OR REPLACE FUNCTION public.exam_selection_options(p_student_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('targetId',t.id,'enrollmentId',e.id,'programSlug',e.program_slug,
   'courseTitle',c.title,'examName',t.exam_name,'examCode',t.exam_code,'provider',t.provider,'version',t.exam_version,'language',t.language,
   'products',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'amountCents',p.retail_amount_cents,
      'country',p.country,'channel',p.delivery_channel)),'[]'::jsonb) FROM public.exam_voucher_products p
      WHERE p.active AND p.valid_until>now() AND p.reviewed_at<=now() AND p.provider=t.provider
      AND (t.exam_code||':'||t.exam_version||':'||t.language)=ANY(p.exam_keys))
   )),'[]'::jsonb)
 FROM public.exam_course_targets t JOIN public.courses c ON c.id=t.course_id
 JOIN public.credential_registry cr ON cr.id=t.credential_id AND cr.is_active AND cr.requires_exam
 AND coalesce(cr.metadata->'exam_identities','[]'::jsonb) @> jsonb_build_array(jsonb_build_object('provider',t.provider,'code',t.exam_code,'version',t.exam_version,'language',t.language,'name',t.exam_name))
 LEFT JOIN public.program_enrollments e ON e.course_id=t.course_id AND e.program_id=t.program_id
   AND (e.user_id=p_student_id OR e.student_id=p_student_id)
   AND (e.user_id IS NULL OR e.user_id=p_student_id) AND (e.student_id IS NULL OR e.student_id=p_student_id)
   AND e.status IN ('active','enrolled','in_progress','confirmed','completed')
 WHERE t.active AND c.status::text='published' AND c.program_id=t.program_id
   AND coalesce(c.metadata->>'sourceVersion','')=t.source_version AND NOT(c.metadata ? 'ownerWithdrawal')
   AND EXISTS(SELECT 1 FROM auth.users WHERE id=p_student_id AND email_confirmed_at IS NOT NULL)
   AND ((e.id IS NOT NULL AND EXISTS(SELECT 1 FROM public.program_credentials pc WHERE pc.program_id=e.program_id AND pc.credential_id=t.credential_id))
      OR (t.allow_external AND NOT EXISTS(SELECT 1 FROM public.program_enrollments pe WHERE pe.user_id=p_student_id OR pe.student_id=p_student_id)));
$$;
REVOKE ALL ON FUNCTION public.exam_selection_options(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.exam_selection_options(uuid) TO service_role;

-- No examination version is inferred from an objective-document date (e.g. OD0123).
-- Canonical issuer identities and exact course targets require separate evidence-backed review.
-- No catalog approvals, SKUs or retail prices are seeded by this migration.

CREATE OR REPLACE FUNCTION public.verify_exam_selection(p_id uuid,p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb;
BEGIN
 v:=exam_security.validate_selection(p_id,false);
 IF (v->>'student_id')::uuid IS DISTINCT FROM p_student_id THEN RAISE EXCEPTION 'EXAM_SELECTION_OWNER_MISMATCH'; END IF;
 RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.verify_exam_selection(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.verify_exam_selection(uuid,uuid) TO service_role;
CREATE UNIQUE INDEX IF NOT EXISTS one_open_exact_exam_request ON public.certiport_exam_requests(user_id,course_id,exam_code) WHERE status IN ('pending','paid','voucher_assigned');

CREATE OR REPLACE FUNCTION exam_security.guard_authorization_selection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM exam_security.installation WHERE id AND enforcement_enabled) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.selection_id IS NOT NULL AND NEW.selection_id IS DISTINCT FROM OLD.selection_id
 THEN RAISE EXCEPTION 'EXAM_AUTHORIZATION_SELECTION_IMMUTABLE'; END IF;
 IF TG_OP='UPDATE' AND (NEW.user_id,NEW.enrollment_id,NEW.program_id,NEW.credential_id,NEW.selection_id) IS NOT DISTINCT FROM
   (OLD.user_id,OLD.enrollment_id,OLD.program_id,OLD.credential_id,OLD.selection_id)
   AND (NEW.status=OLD.status OR NEW.status IN ('passed','failed','expired','revoked')) THEN RETURN NEW; END IF;
 IF NEW.selection_id IS NOT NULL THEN
   v:=exam_security.validate_selection(NEW.selection_id,false);
   IF (NEW.user_id,NEW.enrollment_id,NEW.program_id,NEW.credential_id) IS DISTINCT FROM
      ((v->>'student_id')::uuid,(v->>'enrollment_id')::uuid,(v->>'program_id')::uuid,(v->>'credential_id')::uuid)
      THEN RAISE EXCEPTION 'EXAM_AUTHORIZATION_SELECTION_MISMATCH'; END IF;
 END IF;
 IF NEW.status='scheduled' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'scheduled')
 AND NOT EXISTS(SELECT 1 FROM public.exam_scheduling es WHERE es.authorization_id=NEW.id)
 THEN RAISE EXCEPTION 'EXAM_SCHEDULE_TRANSACTION_REQUIRED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_authorization_selection BEFORE INSERT OR UPDATE OF selection_id,user_id,enrollment_id,program_id,credential_id,status ON public.exam_authorizations FOR EACH ROW EXECUTE FUNCTION exam_security.guard_authorization_selection();

-- A selection-backed invoice must still be valid when payment fulfillment creates a reservation.
CREATE OR REPLACE FUNCTION exam_security.guard_exam_booking() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE invoice public.billing_invoices%rowtype; ids uuid[]; v jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM exam_security.installation WHERE id AND enforcement_enabled) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (NEW.provider_invoice_id,NEW.exam_type,NEW.exam_name,NEW.participant_count,NEW.fee_cents)
 IS DISTINCT FROM (OLD.provider_invoice_id,OLD.exam_type,OLD.exam_name,OLD.participant_count,OLD.fee_cents) THEN RAISE EXCEPTION 'EXAM_BOOKING_IMMUTABLE'; END IF;
 IF NEW.provider_invoice_id IS NULL THEN RAISE EXCEPTION 'EXAM_VERIFIED_INVOICE_REQUIRED'; END IF;
 SELECT * INTO invoice FROM public.billing_invoices WHERE id=NEW.provider_invoice_id FOR SHARE;
 IF NOT FOUND OR invoice.status<>'paid' OR invoice.fulfillment_type<>'testing_booking' THEN RAISE EXCEPTION 'EXAM_PAID_INVOICE_REQUIRED'; END IF;
 IF invoice.created_at<(SELECT cutover FROM exam_security.installation WHERE id) THEN RETURN NEW; END IF;
 ids:=ARRAY(SELECT jsonb_array_elements_text(invoice.fulfillment_payload->'selection_ids')::uuid);
 v:=public.validate_exam_checkout(ids,(invoice.fulfillment_payload->>'payer_id')::uuid);
 IF NEW.exam_type IS DISTINCT FROM v->>'provider' OR NEW.exam_name IS DISTINCT FROM v->>'exam_name'
 OR NEW.participant_count IS DISTINCT FROM (v->>'participant_count')::integer
 OR NEW.fee_cents IS DISTINCT FROM (v->>'total_cents')::bigint
 THEN RAISE EXCEPTION 'EXAM_BOOKING_SELECTION_MISMATCH'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_exam_booking BEFORE INSERT OR UPDATE OF provider_invoice_id,exam_type,exam_name,participant_count,fee_cents ON public.exam_bookings FOR EACH ROW EXECUTE FUNCTION exam_security.guard_exam_booking();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA exam_security FROM PUBLIC,anon,authenticated;

ALTER TABLE public.exam_course_targets ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES auth.users(id);
ALTER TABLE public.exam_voucher_products ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES auth.users(id);
CREATE TABLE IF NOT EXISTS public.exam_verification_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),entity_type text NOT NULL,entity_id uuid NOT NULL,
 event_type text NOT NULL,reviewed_by uuid,recorded_at timestamptz NOT NULL DEFAULT now(),
 evidence_source text NOT NULL
);
ALTER TABLE public.exam_verification_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.exam_verification_events FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.exam_verification_events TO service_role;
CREATE OR REPLACE FUNCTION exam_security.catalog_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND (to_jsonb(NEW)-'active') IS DISTINCT FROM (to_jsonb(OLD)-'active')
 THEN RAISE EXCEPTION 'EXAM_APPROVED_CATALOG_IMMUTABLE'; END IF;
 INSERT INTO public.exam_verification_events(entity_type,entity_id,event_type,reviewed_by,evidence_source)
 VALUES(TG_TABLE_NAME,NEW.id,TG_OP,NEW.reviewed_by,NEW.official_source);
 RETURN NEW;
END $$;
CREATE TRIGGER audit_exam_targets BEFORE INSERT OR UPDATE ON public.exam_course_targets FOR EACH ROW EXECUTE FUNCTION exam_security.catalog_audit();
CREATE TRIGGER audit_exam_products BEFORE INSERT OR UPDATE ON public.exam_voucher_products FOR EACH ROW EXECUTE FUNCTION exam_security.catalog_audit();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA exam_security FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION exam_security.guard_exam_identity_history() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT(coalesce(NEW.metadata->'exam_identities','[]'::jsonb) @> coalesce(OLD.metadata->'exam_identities','[]'::jsonb))
 THEN RAISE EXCEPTION 'EXAM_IDENTITY_HISTORY_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_exam_identity_history BEFORE UPDATE OF metadata ON public.credential_registry FOR EACH ROW EXECUTE FUNCTION exam_security.guard_exam_identity_history();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA exam_security FROM PUBLIC,anon,authenticated;
