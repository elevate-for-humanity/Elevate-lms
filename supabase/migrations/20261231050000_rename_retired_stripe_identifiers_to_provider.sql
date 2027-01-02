-- 20261231050000_rename_retired_stripe_identifiers_to_provider.sql
--
-- Owner ruling (Dec 30, 2026, 22:32-22:57 ET): the 31 Stripe-named
-- columns/tables the Stripe-drop lane had to EXCLUDE from
-- 20261231040000_drop_retired_stripe_schema (because live objects still
-- read them) are renamed to the platform's real payment naming -- the
-- provider_* convention established by the dd75f31c repoint. Billing is
-- QuickBooks + PayPal only; Stripe is eradicated and never reintroduced.
--
-- SEQUENCING: versioned AFTER the drop migration 20261231040000 and
-- after 20261231043000. Apply order: 20261231040000 first (its own
-- serving gate), then this migration. The two are object-disjoint (this
-- migration touches none of the drop set), so this migration is also
-- valid if it applies first; version order is the intended order.
--
-- DESIGN (production census, Dec 31 2026, project cuxzzpsyufcewtmicszk):
-- 23 of the 24 base-table columns already have a provider_* twin column
-- written by the repoint era, and every populated pair is perfectly in
-- sync (only_stripe=0, only_provider=0, conflicting=0 on all 23 pairs).
-- For those, the rename is a CONVERGENCE: every dependent view,
-- trigger function, and RPC is repointed to the provider twin inside
-- this transaction, a provider-side mirror of every stripe-side index
-- (unique ones included) is created first, a defensive backfill runs,
-- and only then is the stripe column dropped. Two objects have no twin
-- and get true renames: store_entitlements.stripe_payment_intent_id ->
-- provider_payment_intent_id, and the two tables
-- tenant_stripe_customers -> tenant_provider_customers and
-- stripe_sessions_staging -> provider_sessions_staging.
-- Three RPCs are renamed with their parameter names:
-- upsert_license_from_stripe -> upsert_license_from_provider,
-- apply_stripe_subscription_update -> apply_provider_subscription_update,
-- upsert_stripe_session -> upsert_provider_session.
-- The 7 view output columns follow from the view recreations below.
--
-- DELIBERATE NON-CHANGES (data values / contracts, not identifiers):
-- enroll_application keeps its 'stripe_repair' source tag, its local
-- v_stripe_paid variable, and its 'stripe_paid' return key; the
-- funding_source value 'stripe' in v_enrolled_not_paid and the
-- billing_provider CHECK value lists stay (historical row values);
-- webhook_events_processed_stripe_archive stays exactly as named
-- (owner-ruled forensic archive, migration 20261229150000).

-- =====================================================================
-- SECTION 0: precondition -- no stripe/provider pair may disagree.
-- If any pair has diverged since the census, abort loudly instead of
-- losing data.
-- =====================================================================
do $$
declare
  pair record;
  bad bigint;
begin
  for pair in
    select * from (values
      ('billing_migration_authorizations','legacy_stripe_subscription_id','legacy_provider_subscription_id'),
      ('billing_schedules','legacy_stripe_subscription_id','legacy_provider_subscription_id'),
      ('host_shop_applications','stripe_session_id','provider_session_id'),
      ('licenses','stripe_customer_id','provider_customer_id'),
      ('licenses','stripe_subscription_id','provider_subscription_id'),
      ('managed_licenses','stripe_customer_id','provider_customer_id'),
      ('managed_licenses','stripe_subscription_id','provider_subscription_id'),
      ('nds_training_courses','stripe_price_id','provider_price_id'),
      ('nds_training_courses','stripe_product_id','provider_product_id'),
      ('organization_subscriptions','stripe_customer_id','provider_customer_id'),
      ('organization_subscriptions','stripe_subscription_id','provider_subscription_id'),
      ('program_enrollments','stripe_checkout_session_id','provider_checkout_session_id'),
      ('program_enrollments','stripe_payment_intent_id','provider_payment_intent_id'),
      ('store_prices','stripe_price_id','provider_price_id'),
      ('tax_intake','stripe_session_id','provider_session_id'),
      ('tenant_licenses','stripe_customer_id','provider_customer_id'),
      ('tenant_licenses','stripe_price_id','provider_price_id'),
      ('tenant_licenses','stripe_subscription_id','provider_subscription_id'),
      ('tenant_stripe_customers','stripe_customer_id','provider_customer_id'),
      ('tenants','stripe_customer_id','provider_customer_id'),
      ('tenants','stripe_subscription_id','provider_subscription_id'),
      ('training_programs','stripe_price_id','provider_price_id'),
      ('training_programs','stripe_product_id','provider_product_id')
    ) as p(tbl, scol, pcol)
  loop
    if exists (select 1 from information_schema.columns
               where table_schema='public' and table_name=pair.tbl and column_name=pair.scol) then
      execute format('select count(*) from public.%I where %I is not null and (%I is null or %I::text <> %I::text)',
                     pair.tbl, pair.scol, pair.pcol, pair.pcol, pair.scol) into bad;
      if bad > 0 then
        raise exception 'rename aborted: %.% has % rows diverging from %', pair.tbl, pair.scol, bad, pair.pcol;
      end if;
    end if;
  end loop;
end $$;

-- =====================================================================
-- SECTION 1: provider-side mirror indexes (unique parity first, so a
-- uniqueness guarantee is never unenforced across the column drops).
-- =====================================================================
create unique index if not exists billing_migration_authorizati_user_id_legacy_provider_sub_key
  on public.billing_migration_authorizations (user_id, legacy_provider_subscription_id);
create unique index if not exists host_shop_applications_provider_session_uidx
  on public.host_shop_applications (provider_session_id) where provider_session_id is not null;
create unique index if not exists organization_subscriptions_provider_subscription_id_key
  on public.organization_subscriptions (provider_subscription_id);
create unique index if not exists store_prices_provider_price_id_key
  on public.store_prices (provider_price_id);
create unique index if not exists tenant_licenses_provider_subscription_uidx
  on public.tenant_licenses (provider_subscription_id) where provider_subscription_id is not null;
create unique index if not exists program_enrollments_unique_provider_checkout_session
  on public.program_enrollments (provider_checkout_session_id) where provider_checkout_session_id is not null;
create unique index if not exists program_enrollments_unique_provider_payment_intent
  on public.program_enrollments (provider_payment_intent_id) where provider_payment_intent_id is not null;
create index if not exists idx_licenses_provider_customer_id
  on public.licenses (provider_customer_id);
create index if not exists idx_licenses_provider_subscription_id
  on public.licenses (provider_subscription_id);
create index if not exists idx_org_subscriptions_provider_customer
  on public.organization_subscriptions (provider_customer_id);
create index if not exists idx_program_enrollments_provider
  on public.program_enrollments (provider_payment_intent_id);
create index if not exists idx_tenant_licenses_provider_subscription_id
  on public.tenant_licenses (provider_subscription_id);
create index if not exists idx_nds_courses_provider
  on public.nds_training_courses (provider_product_id);
create index if not exists idx_training_programs_provider
  on public.training_programs (provider_product_id);
create index if not exists idx_tax_intake_provider_session
  on public.tax_intake (provider_session_id);

-- =====================================================================
-- SECTION 2: table renames + surviving index/constraint renames +
-- the tenant customers mirror indexes (created after the rename so
-- they bind to the new table name).
-- =====================================================================
do $$
begin
  if exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
             where n.nspname='public' and c.relname='tenant_stripe_customers' and c.relkind='r') then
    alter table public.tenant_stripe_customers rename to tenant_provider_customers;
  end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
             where n.nspname='public' and c.relname='stripe_sessions_staging' and c.relkind='r') then
    alter table public.stripe_sessions_staging rename to provider_sessions_staging;
  end if;
end $$;

alter index if exists public.tenant_stripe_customers_pkey rename to tenant_provider_customers_pkey;
do $$
begin
  if exists (select 1 from pg_constraint where conname='tenant_stripe_customers_tenant_id_fkey'
             and conrelid='public.tenant_provider_customers'::regclass) then
    alter table public.tenant_provider_customers
      rename constraint tenant_stripe_customers_tenant_id_fkey to tenant_provider_customers_tenant_id_fkey;
  end if;
end $$;
create unique index if not exists tenant_provider_customers_provider_customer_id_key
  on public.tenant_provider_customers (provider_customer_id);
create index if not exists tenant_provider_customers_customer_idx
  on public.tenant_provider_customers (provider_customer_id);

alter index if exists public.stripe_sessions_staging_pkey rename to provider_sessions_staging_pkey;
alter index if exists public.idx_stripe_sessions_application_id rename to idx_provider_sessions_application_id;
alter index if exists public.idx_stripe_sessions_created_at rename to idx_provider_sessions_created_at;
alter index if exists public.idx_stripe_sessions_email rename to idx_provider_sessions_email;
alter index if exists public.idx_stripe_sessions_payment_intent rename to idx_provider_sessions_payment_intent;
alter index if exists public.idx_stripe_sessions_program_slug rename to idx_provider_sessions_program_slug;

-- =====================================================================
-- SECTION 3: the one true column rename (no provider twin exists).
-- =====================================================================
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema='public' and table_name='store_entitlements'
               and column_name='stripe_payment_intent_id') then
    alter table public.store_entitlements
      rename column stripe_payment_intent_id to provider_payment_intent_id;
  end if;
end $$;

-- =====================================================================
-- SECTION 4: views (drop + recreate; CREATE OR REPLACE cannot rename
-- output columns). Definitions are the production pg_get_viewdef
-- output with only the identifier substitutions applied; grants and
-- security_invoker options replayed from the production ACLs.
-- =====================================================================
drop view public.program_catalog;
create view public.program_catalog as
 SELECT id,
    slug,
    name,
    category,
    description,
    duration_formatted,
    tuition_dollars,
    total_cost_dollars,
    provider_product_id,
    provider_price_id,
    funding_types,
    wioa_eligible,
    wrg_eligible,
    apprenticeship_registered,
    certification_name
   FROM training_programs
  WHERE is_active = true
  ORDER BY category, name;
grant all on public.program_catalog to service_role;
grant select on public.program_catalog to authenticated;

drop view public.nds_course_catalog;
create view public.nds_course_catalog with (security_invoker = true) as
 SELECT id,
    course_code,
    course_name,
    description,
    category,
    duration_hours,
    nds_wholesale_cost,
    elevate_retail_price,
    markup_percentage,
    provider_product_id,
    provider_price_id,
    external_course_url,
    certification_name,
    is_active,
    is_new,
    is_popular
   FROM nds_training_courses
  WHERE is_active = true
  ORDER BY (
        CASE category
            WHEN 'Supervisor Training'::text THEN 1
            WHEN 'Employee Training'::text THEN 2
            WHEN 'Collector Certification'::text THEN 3
            WHEN 'DER Training'::text THEN 4
            WHEN 'Advanced Training'::text THEN 5
            ELSE 6
        END), elevate_retail_price;
grant all on public.nds_course_catalog to service_role;
grant select on public.nds_course_catalog to authenticated;

drop view public.store_subscription_pricing;
create view public.store_subscription_pricing as
 SELECT sp.id AS product_id,
    sp.name AS product_name,
    sp.description,
    '{}'::jsonb AS features,
    spr.id AS price_id,
    spr.provider_price_id,
    spr."interval",
    spr.amount_cents,
    round(spr.amount_cents::numeric / 100.0, 2) AS amount_dollars,
        CASE spr."interval"
            WHEN 'month'::text THEN 'Monthly'::text
            WHEN 'year'::text THEN 'Annual'::text
            ELSE initcap(spr."interval")
        END AS billing_period,
        CASE spr."interval"
            WHEN 'year'::text THEN round(spr.amount_cents::numeric / 100.0 / 12::numeric, 2)
            ELSE round(spr.amount_cents::numeric / 100.0, 2)
        END AS effective_monthly_price,
    spr.trial_period_days
   FROM store_products sp
     JOIN store_prices spr ON spr.product_id = sp.id
  WHERE sp.status = 'active'::text AND spr.active = true AND sp.status = 'active'::text
  ORDER BY spr.amount_cents;
grant all on public.store_subscription_pricing to service_role;

drop view public.v_enrolled_not_paid;
create view public.v_enrolled_not_paid with (security_invoker = true) as
 SELECT id AS enrollment_id,
    user_id,
    student_id,
    program_slug,
    enrollment_state,
    funding_source,
    created_at,
    provider_checkout_session_id,
    provider_payment_intent_id,
    ( SELECT max(af.verification_status) AS max
           FROM applications a
             JOIN application_financials af ON af.application_id = a.id
          WHERE (a.user_id = pe.user_id OR a.user_id = pe.student_id) AND a.program_slug = pe.program_slug) AS verification_status
   FROM program_enrollments pe
  WHERE (lower(COALESCE(NULLIF(enrollment_state, ''::text), status)) = ANY (ARRAY['active'::text, 'enrolled'::text, 'approved'::text, 'in_progress'::text])) AND (regexp_replace(lower(TRIM(BOTH FROM funding_source)), '[ -]+'::text, '_'::text, 'g'::text) = ANY (ARRAY['self_pay'::text, 'stripe'::text, 'paypal'::text, 'affirm'::text, 'sezzle'::text])) AND NOT (EXISTS ( SELECT 1
           FROM applications a
             JOIN application_financials af ON af.application_id = a.id
          WHERE (a.user_id = pe.user_id OR a.user_id = pe.student_id) AND a.program_slug = pe.program_slug AND af.verification_status = 'verified'::text)) AND NOT (EXISTS ( SELECT 1
           FROM provider_sessions_staging s
          WHERE s.payment_status = 'paid'::text AND (s.session_id = pe.provider_checkout_session_id OR pe.provider_payment_intent_id IS NOT NULL AND s.payment_intent = pe.provider_payment_intent_id))) AND NOT (EXISTS ( SELECT 1
           FROM payments p
          WHERE p.enrollment_id = pe.id AND (p.status = ANY (ARRAY['completed'::text, 'paid'::text, 'succeeded'::text, 'captured'::text])) AND COALESCE(p.captured_amount_cents::numeric, p.amount_cents::numeric, p.amount * 100::numeric) > COALESCE(p.refunded_amount_cents, 0)::numeric)) AND NOT (EXISTS ( SELECT 1
           FROM payment_logs pl
          WHERE (pl.enrollment_id = pe.id OR (pl.metadata ->> 'program_enrollment_id'::text) = pe.id::text) AND (pl.status = ANY (ARRAY['completed'::text, 'paid'::text, 'succeeded'::text])) AND pl.amount > 0)) AND NOT (EXISTS ( SELECT 1
           FROM billing_invoices bi
          WHERE bi.status = 'paid'::text AND bi.paid_at IS NOT NULL AND bi.total_cents > 0 AND (bi.fulfillment_type = ANY (ARRAY['tuition_payment'::text, 'program_enrollment'::text, 'apprenticeship_deposit'::text])) AND (bi.fulfillment_payload ->> 'enrollment_id'::text) = pe.id::text));
grant all on public.v_enrolled_not_paid to service_role;

drop view public.v_paid_not_enrolled;
create view public.v_paid_not_enrolled with (security_invoker = true) as
 SELECT s.session_id,
    s.email,
    s.amount,
    s.program_slug,
    s.application_id,
    s.user_id,
    s.student_id,
    s.kind,
    s.created_at AS paid_at,
    a.id AS app_id_resolved,
    a.status AS app_status,
        CASE
            WHEN NULLIF(TRIM(BOTH FROM s.program_slug), ''::text) IS NULL THEN 'program_unidentified'::text
            WHEN COALESCE(NULLIF(s.user_id, ''::text), NULLIF(s.student_id, ''::text), a.user_id::text) IS NULL THEN 'learner_unidentified'::text
            ELSE 'enrollment_unlinked'::text
        END AS review_category
   FROM provider_sessions_staging s
     LEFT JOIN applications a ON a.id::text = s.application_id
  WHERE s.payment_status = 'paid'::text AND NOT (EXISTS ( SELECT 1
           FROM program_enrollments pe
          WHERE pe.provider_checkout_session_id = s.session_id OR s.payment_intent IS NOT NULL AND pe.provider_payment_intent_id = s.payment_intent OR COALESCE(pe.user_id, pe.student_id)::text = COALESCE(NULLIF(s.user_id, ''::text), NULLIF(s.student_id, ''::text)) AND pe.program_slug = s.program_slug AND s.program_slug IS NOT NULL OR pe.user_id = a.user_id AND pe.program_slug = s.program_slug AND a.user_id IS NOT NULL));
grant all on public.v_paid_not_enrolled to service_role;

-- =====================================================================
-- SECTION 5: functions (bodies are the production pg_get_functiondef
-- output with only the identifier substitutions applied).
-- =====================================================================
-- settle_paid_implementation_order: legacy_stripe_subscription_id -> legacy_provider_subscription_id
CREATE OR REPLACE FUNCTION public.settle_paid_implementation_order(p_billing_invoice_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  invoice public.billing_invoices%rowtype;
  purchase public.implementation_orders%rowtype;
  new_paid bigint;
  schedule_id uuid;
begin
  select * into strict invoice from public.billing_invoices where id = p_billing_invoice_id for update;
  if invoice.status <> 'paid' or invoice.paid_at is null or invoice.provider NOT IN ('quickbooks','paypal')
     or invoice.provider_invoice_id is null or upper(invoice.currency) <> 'USD'
     or invoice.fulfillment_type is null or invoice.fulfillment_type not in ('implementation_package','implementation_installment')
     or invoice.total_cents <= 0 then
    raise exception 'Verified paid implementation invoice required';
  end if;
  select * into strict purchase from public.implementation_orders
    where id = (invoice.fulfillment_payload->>'implementation_order_id')::uuid for update;
  -- Older checkouts linked the contact only after QuickBooks issued the invoice.
  -- Restore it exclusively from the verified original invoice, under the order lock.
  if purchase.customer_email is null then
    if invoice.fulfillment_type <> 'implementation_package' or
       invoice.idempotency_key is distinct from 'implementation:' || purchase.id || ':' || purchase.payment_choice or
       nullif(trim(invoice.customer_email),'') is null or
       lower(invoice.fulfillment_payload->>'buyer_email') is distinct from lower(invoice.customer_email) then
      raise exception 'Original implementation invoice buyer could not be verified';
    end if;
    purchase.customer_email := lower(invoice.customer_email);
  end if;
  if lower(invoice.customer_email) is distinct from lower(purchase.customer_email) or
     invoice.customer_external_key is distinct from 'implementation:' || lower(purchase.customer_email) or
     (invoice.fulfillment_payload->>'amount_cents')::bigint is distinct from invoice.total_cents then
    raise exception 'Implementation invoice differs from the order';
  end if;
  if exists (select 1 from public.implementation_payment_receipts r where r.billing_invoice_id = invoice.id and
             r.order_id = purchase.id and r.amount_cents = invoice.total_cents) then
    return purchase.id;
  end if;
  new_paid := purchase.amount_paid_cents + invoice.total_cents;
  if new_paid > purchase.package_total_cents then raise exception 'Payment exceeds the order balance'; end if;
  if invoice.fulfillment_type = 'implementation_package' then
    if purchase.status not in ('pending','payment_failed') or purchase.amount_paid_cents <> 0
       or invoice.idempotency_key <> 'implementation:' || purchase.id || ':' || purchase.payment_choice
       or purchase.checkout_amount_cents <> invoice.total_cents
       or invoice.fulfillment_payload->>'payment_choice' is distinct from purchase.payment_choice
       or (invoice.fulfillment_payload->>'package_total_cents')::bigint is distinct from purchase.package_total_cents
       or (purchase.provider_invoice_id is not null and purchase.provider_invoice_id <> invoice.provider_invoice_id) then
      raise exception 'Initial implementation payment differs from the purchase';
    end if;
    if purchase.payment_choice = 'deposit' then
      if purchase.installment_count <= 0 or purchase.installment_amount_cents <= 0
         or purchase.package_total_cents::bigint <> new_paid + purchase.installment_count::bigint * purchase.installment_amount_cents then
        raise exception 'Implementation installment terms do not equal the outstanding balance';
      end if;
      if exists (select 1 from public.billing_schedules s
          where s.canonical_product_key = 'implementation-balance-' || purchase.id and
            (s.customer_external_key is distinct from invoice.customer_external_key or s.provider <> 'quickbooks')) then
        raise exception 'Existing implementation schedule belongs to a different buyer or provider';
      end if;
      insert into public.billing_schedules as prior(customer_external_key,customer_name,customer_email,canonical_product_key,
        product_name,provider,amount_cents,cadence,next_invoice_date,remaining_invoices,status,collection_mode,collection_provider,
        fulfillment_type,fulfillment_payload)
      values(invoice.customer_external_key,coalesce(purchase.customer_name,purchase.customer_email),purchase.customer_email,
        'implementation-balance-' || purchase.id, purchase.package_name || ' installment','quickbooks',
        purchase.installment_amount_cents,'monthly',((invoice.paid_at at time zone 'UTC')::date + interval '1 month')::date,
        purchase.installment_count,'active','manual_invoice','none','implementation_installment',
        jsonb_build_object('implementation_order_id',purchase.id))
      on conflict (provider,customer_external_key,canonical_product_key) do update set
        next_invoice_date=excluded.next_invoice_date,collection_mode=excluded.collection_mode,
        collection_provider=excluded.collection_provider,fulfillment_type=excluded.fulfillment_type,
        fulfillment_payload=excluded.fulfillment_payload,updated_at=now()
      where lower(prior.customer_email)=lower(excluded.customer_email)
        and prior.status='active' and prior.amount_cents=excluded.amount_cents
        and prior.cadence=excluded.cadence and prior.remaining_invoices=excluded.remaining_invoices
        and prior.legacy_provider_subscription_id is null and prior.provider_subscription_id is null
        and prior.provider_approval_url is null and prior.provider_status='not_configured'
        and (prior.fulfillment_type is null or prior.fulfillment_type=excluded.fulfillment_type)
        and (prior.fulfillment_payload='{}'::jsonb or prior.fulfillment_payload=excluded.fulfillment_payload)
        and not exists (select 1 from public.billing_invoices issued where issued.billing_schedule_id=prior.id
          or issued.idempotency_key like 'schedule:' || prior.id || ':%')
      returning id into schedule_id;
      if schedule_id is null then
        raise exception 'Existing implementation schedule has different terms, a hold, or prior billing; reconciliation required';
      end if;
    elsif new_paid <> purchase.package_total_cents then
      raise exception 'Full payment does not equal the package total';
    end if;
  else
    if purchase.status <> 'deposit_paid' or purchase.payment_choice <> 'deposit'
       or invoice.total_cents <> purchase.installment_amount_cents
       or purchase.installments_paid >= purchase.installment_count or not exists (
         select 1 from public.billing_schedules s where s.id = invoice.billing_schedule_id and
           s.provider = 'quickbooks' and s.customer_external_key = invoice.customer_external_key and
           s.canonical_product_key = 'implementation-balance-' || purchase.id and
           s.fulfillment_type = 'implementation_installment' and
           invoice.idempotency_key = 'schedule:' || s.id || ':' || to_char(invoice.due_at,'YYYY-MM-DD')
       ) then raise exception 'Installment does not match its verified purchase schedule'; end if;
  end if;
  insert into public.implementation_payment_receipts(billing_invoice_id,order_id,amount_cents,paid_at)
    values(invoice.id,purchase.id,invoice.total_cents,invoice.paid_at);
  update public.implementation_orders set
    customer_email = purchase.customer_email,
    status = case when new_paid = package_total_cents then 'paid_in_full' else 'deposit_paid' end,
    amount_paid_cents = new_paid, balance_due_cents = package_total_cents - new_paid,
    installments_paid = installments_paid + case when invoice.fulfillment_type = 'implementation_installment' then 1 else 0 end,
    billing_provider = invoice.provider, provider_invoice_id = coalesce(provider_invoice_id,invoice.provider_invoice_id),
    paid_at = coalesce(paid_at,invoice.paid_at), updated_at = now() where id = purchase.id;
  return purchase.id;
end; $function$
;

-- capture_domain_orchestration_event_v1: host_shop payload key + column -> provider_session_id
CREATE OR REPLACE FUNCTION public.capture_domain_orchestration_event_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user text;
  v_course text;
begin
  if tg_table_name = 'applications' then
    if tg_op = 'INSERT' and new.status = 'submitted' then
      perform public.enqueue_platform_event_v1(
        'application.submitted','application','db.trigger.applications','application',new.id::text,
        new.user_id,null,new.id::text,'application-submitted:' || new.id::text,
        jsonb_build_object('program_id',new.program_id,'program_slug',coalesce(new.program_slug,new.pathway_slug,new.program_interest),'source',new.source)
      );
    elsif tg_op = 'UPDATE' then
      if old.status is distinct from new.status and new.status = 'submitted' then
        perform public.enqueue_platform_event_v1(
          'application.submitted','application','db.trigger.applications','application',new.id::text,
          new.user_id,null,new.id::text,'application-submitted:' || new.id::text,
          jsonb_build_object('program_id',new.program_id,'program_slug',coalesce(new.program_slug,new.pathway_slug,new.program_interest),'source',new.source)
        );
      end if;
      if old.status is distinct from new.status and new.status = 'approved' then
        perform public.enqueue_platform_event_v1(
          'application.approved','application','db.trigger.applications','application',new.id::text,
          coalesce(new.reviewer_id,new.eligibility_verified_by,new.funding_verified_by),null,new.id::text,
          'application-approved:' || new.id::text,
          jsonb_build_object('user_id',new.user_id,'program_id',new.program_id,'program_slug',coalesce(new.program_slug,new.pathway_slug,new.program_interest),'funding_source',coalesce(new.funding_source,new.recommended_funding_source))
        );
      end if;
    end if;

  elsif tg_table_name = 'program_enrollments' then
    if tg_op = 'INSERT' and (new.status = 'active' or new.enrollment_state in ('active','enrolled')) then
      perform public.enqueue_platform_event_v1(
        'enrollment.confirmed','enrollment','db.trigger.program_enrollments','program_enrollment',new.id::text,
        coalesce(new.user_id,new.student_id),new.tenant_id,new.id::text,'enrollment-confirmed:' || new.id::text,
        jsonb_build_object('program_id',new.program_id,'program_slug',new.program_slug,'course_id',new.course_id,'funding_source',new.funding_source)
      );
    elsif tg_op = 'UPDATE' then
      if (old.status is distinct from new.status or old.enrollment_state is distinct from new.enrollment_state)
         and (new.status = 'active' or new.enrollment_state in ('active','enrolled')) then
        perform public.enqueue_platform_event_v1(
          'enrollment.confirmed','enrollment','db.trigger.program_enrollments','program_enrollment',new.id::text,
          coalesce(new.user_id,new.student_id),new.tenant_id,new.id::text,'enrollment-confirmed:' || new.id::text,
          jsonb_build_object('program_id',new.program_id,'program_slug',new.program_slug,'course_id',new.course_id,'funding_source',new.funding_source)
        );
      end if;
      if old.orientation_completed_at is null and new.orientation_completed_at is not null then
        perform public.enqueue_platform_event_v1(
          'orientation.completed','enrollment','db.trigger.program_enrollments','program_enrollment',new.id::text,
          coalesce(new.user_id,new.student_id),new.tenant_id,new.id::text,'orientation-completed:' || new.id::text,
          jsonb_build_object('program_id',new.program_id,'program_slug',new.program_slug)
        );
      end if;
      if old.host_shop_id is distinct from new.host_shop_id and new.host_shop_id is not null then
        perform public.enqueue_platform_event_v1(
          'apprentice.assigned','workforce','db.trigger.program_enrollments','program_enrollment',new.id::text,
          coalesce(new.user_id,new.student_id),new.tenant_id,new.id::text,'apprentice-assigned:' || new.id::text || ':' || new.host_shop_id::text,
          jsonb_build_object('host_shop_id',new.host_shop_id,'program_id',new.program_id,'program_slug',new.program_slug)
        );
      end if;
    end if;

  elsif tg_table_name = 'course_enrollments' then
    if (tg_op = 'INSERT' and (new.completed_at is not null or new.status = 'completed'))
       or (tg_op = 'UPDATE' and ((old.completed_at is null and new.completed_at is not null) or (old.status is distinct from new.status and new.status = 'completed'))) then
      v_user := coalesce(new.student_id::text,new.id::text);
      v_course := coalesce(new.course_id::text,new.id::text);
      perform public.enqueue_platform_event_v1(
        'course.completed','lms','db.trigger.course_enrollments','course',v_course,
        new.student_id,null,new.id::text,'course-completed:' || v_user || ':' || v_course,
        jsonb_build_object('enrollment_id',new.id,'student_id',new.student_id,'course_id',new.course_id,'score',new.score)
      );
    end if;

  elsif tg_table_name = 'course_progress' then
    if (tg_op = 'INSERT' and (new.completed_at is not null or new.status = 'completed' or coalesce(new.progress_percentage,0) >= 100))
       or (tg_op = 'UPDATE' and ((old.completed_at is null and new.completed_at is not null) or (old.status is distinct from new.status and new.status = 'completed') or (coalesce(old.progress_percentage,0) < 100 and coalesce(new.progress_percentage,0) >= 100))) then
      v_user := coalesce(new.user_id::text,new.id::text);
      v_course := coalesce(new.course_id::text,new.id::text);
      perform public.enqueue_platform_event_v1(
        'course.completed','lms','db.trigger.course_progress','course',v_course,
        new.user_id,null,new.id::text,'course-completed:' || v_user || ':' || v_course,
        jsonb_build_object('progress_id',new.id,'enrollment_id',new.enrollment_id,'user_id',new.user_id,'course_id',new.course_id,'progress_percentage',new.progress_percentage)
      );
    end if;

  elsif tg_table_name = 'certificates' then
    if tg_op = 'INSERT' then
      perform public.enqueue_platform_event_v1(
        'certificate.issued','credential','db.trigger.certificates','certificate',new.id::text,
        coalesce(new.user_id,new.student_id),new.tenant_id,new.id::text,'certificate-issued:' || new.id::text,
        jsonb_build_object('course_id',new.course_id,'program_id',new.program_id,'enrollment_id',new.enrollment_id,'certificate_number',new.certificate_number)
      );
    end if;

  elsif tg_table_name = 'host_shop_applications' then
    if (tg_op = 'INSERT' and new.status = 'approved')
       or (tg_op = 'UPDATE' and old.status is distinct from new.status and new.status = 'approved') then
      perform public.enqueue_platform_event_v1(
        'host_shop.approved','workforce','db.trigger.host_shop_applications','host_shop_application',new.id::text,
        null,null,new.id::text,'host-shop-approved:' || new.id::text,
        jsonb_build_object('course_slug',new.course_slug,'provider_session_id',new.provider_session_id)
      );
    end if;

  elsif tg_table_name = 'exam_sessions' then
    if tg_op = 'INSERT' then
      perform public.enqueue_platform_event_v1(
        'testing.registration_created','testing','db.trigger.exam_sessions','exam_session',new.id::text,
        new.student_id,new.tenant_id,new.id::text,'testing-registration:' || new.id::text,
        jsonb_build_object('provider',new.provider::text,'exam_code',new.exam_code,'program_slug',new.program_slug,'is_retest',new.is_retest)
      );
    end if;
  end if;

  return new;
end;
$function$
;

-- close_managed_trial_on_paid_subscription: org_subscriptions + managed_licenses columns -> provider_*
CREATE OR REPLACE FUNCTION public.close_managed_trial_on_paid_subscription()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.provider_subscription_id is not null and new.status in ('active','trialing') then
    update public.managed_licenses
      set status = 'canceled',
          canceled_at = coalesce(canceled_at, now()),
          provider_subscription_id = new.provider_subscription_id,
          provider_customer_id = new.provider_customer_id,
          last_payment_status = 'converted_to_paid',
          current_period_start = new.current_period_start,
          current_period_end = new.current_period_end,
          updated_at = now()
    where organization_id = new.organization_id
      and tier in ('trial','managed-trial')
      and status <> 'canceled';
  end if;
  return new;
end;
$function$
;

-- tax_intake_sanitize_insert: NEW.stripe_session_id -> NEW.provider_session_id
CREATE OR REPLACE FUNCTION public.tax_intake_sanitize_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
                                            BEGIN
                                              -- Force server-controlled fields to safe defaults
                                                NEW.paid := false;
                                                  NEW.provider_session_id := null;

                                                    -- Validate service_type
                                                      IF NEW.service_type NOT IN ('full', 'self') THEN
                                                          RAISE EXCEPTION 'Invalid service_type: must be full or self';
                                                            END IF;

                                                              -- If full prep, clear diy_service
                                                                IF NEW.service_type = 'full' THEN
                                                                    NEW.diy_service := null;
                                                                      END IF;

                                                                        -- If self prep, require diy_service
                                                                          IF NEW.service_type = 'self' AND NEW.diy_service IS NULL THEN
                                                                              RAISE EXCEPTION 'diy_service required when service_type is self';
                                                                                END IF;

                                                                                  -- Validate diy_service if provided
                                                                                    IF NEW.diy_service IS NOT NULL AND NEW.diy_service NOT IN ('review', 'consultation', 'guided', 'credit') THEN
                                                                                        RAISE EXCEPTION 'Invalid diy_service';
                                                                                          END IF;

                                                                                            RETURN NEW;
                                                                                            END;
                                                                                            $function$
;

-- enroll_application(p_application_id uuid, p_actor_id uuid): staging table -> provider_sessions_staging
CREATE OR REPLACE FUNCTION public.enroll_application(p_application_id uuid, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_app            RECORD;
  v_program        RECORD;
  v_ap_id          UUID;
  v_course_id      UUID;
  v_enrollment_id  UUID;
BEGIN
  -- 1. Lock application row
  SELECT * INTO v_app
  FROM   public.applications
  WHERE  id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPLICATION_NOT_FOUND: %', p_application_id;
  END IF;

  -- 2. State gate — trigger enforces approved → ready_to_enroll → enrolled
  IF v_app.status <> 'ready_to_enroll' THEN
    RAISE EXCEPTION 'INVALID_STATE: expected ready_to_enroll, got %', v_app.status;
  END IF;

  -- 3. User account gate
  IF v_app.user_id IS NULL THEN
    RAISE EXCEPTION 'NO_USER_ACCOUNT: application % has no user_id', p_application_id;
  END IF;

  -- 4. Funding gate
  IF NOT (
    v_app.funding_verified = TRUE
    OR v_app.payment_received_at IS NOT NULL
    OR (v_app.eligibility_status = 'approved' AND v_app.has_workone_approval = TRUE)
  ) THEN
    RAISE EXCEPTION 'FUNDING_NOT_VERIFIED: application % has no verified funding', p_application_id;
  END IF;

  -- 5. Payment coupling gate (self-pay only)
  -- WIOA/WorkOne paths bypass this check via funding_verified or has_workone_approval.
  IF v_app.payment_received_at IS NOT NULL
     AND v_app.funding_verified IS NOT TRUE
     AND v_app.has_workone_approval IS NOT TRUE
  THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.provider_sessions_staging
      WHERE  application_id = p_application_id
      AND    payment_status = 'paid'
      AND    kind           IN ('full', 'bnpl')
    ) THEN
      RAISE EXCEPTION 'PAYMENT_NOT_VERIFIED: no paid Stripe session for application %', p_application_id
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- 6. Program gate
  SELECT * INTO v_program
  FROM   public.programs
  WHERE  slug = v_app.program_slug
  LIMIT  1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_PROGRAM: slug % not found', v_app.program_slug;
  END IF;

  IF v_program.delivery_model IS NULL THEN
    RAISE EXCEPTION 'PROGRAM_NOT_CONFIGURED: % has no delivery_model', v_app.program_slug;
  END IF;

  -- 7. internal_lms: full canonical chain — all three must pass
  IF v_program.delivery_model = 'internal_lms' THEN

    -- 7a. Canonical program binding (provides non-null program_id FK)
    SELECT id INTO v_ap_id
    FROM   public.apprenticeship_programs
    WHERE  slug = v_app.program_slug
    LIMIT  1;

    IF v_ap_id IS NULL THEN
      RAISE EXCEPTION 'PROGRAM_BINDING_MISSING: program % has delivery_model=internal_lms but no apprenticeship_programs row', v_app.program_slug
        USING ERRCODE = 'P0001';
    END IF;

    -- 7b. Active course binding
    SELECT id INTO v_course_id
    FROM   public.training_courses
    WHERE  program_id = v_program.id
    AND    is_active  = TRUE
    LIMIT  1;

    IF v_course_id IS NULL THEN
      RAISE EXCEPTION 'LMS_NOT_READY: program % has no active training_courses row', v_app.program_slug
        USING ERRCODE = 'P0001';
    END IF;

    -- 7c. Deliverable content bound to this program_id (stray lessons from other programs excluded)
    IF NOT EXISTS (
      SELECT 1 FROM public.curriculum_lessons
      WHERE  program_id = v_program.id
      AND    status     = 'published'
    ) THEN
      RAISE EXCEPTION 'LMS_NOT_READY: program % has no published curriculum_lessons', v_app.program_slug
        USING ERRCODE = 'P0001';
    END IF;

  END IF;

  -- 8. Route by delivery model
  IF v_program.delivery_model = 'internal_lms' THEN
    -- v_ap_id guaranteed non-null (gate 7a passed)
    INSERT INTO public.program_enrollments (
      user_id, program_id, program_slug, email, full_name,
      amount_paid_cents, funding_source, status, enrollment_state, enrolled_at
    )
    VALUES (
      v_app.user_id,
      v_ap_id,
      v_app.program_slug,
      v_app.email,
      COALESCE(v_app.first_name, '') || ' ' || COALESCE(v_app.last_name, ''),
      0,
      COALESCE(v_app.funding_type, 'pending'),
      'active',
      'active',
      NOW()
    )
    ON CONFLICT (user_id, program_slug) DO UPDATE
      SET enrollment_state = 'active',
          status           = 'active',
          updated_at       = NOW()
    RETURNING id INTO v_enrollment_id;

  ELSE
    INSERT INTO public.external_program_enrollments (
      user_id, program_slug, email, full_name,
      delivery_model, status, enrolled_at
    )
    VALUES (
      v_app.user_id,
      v_app.program_slug,
      v_app.email,
      COALESCE(v_app.first_name, '') || ' ' || COALESCE(v_app.last_name, ''),
      v_program.delivery_model,
      'active',
      NOW()
    )
    ON CONFLICT (user_id, program_slug) DO UPDATE
      SET status     = 'active',
          updated_at = NOW()
    RETURNING id INTO v_enrollment_id;
  END IF;

  -- 9. Advance application status
  UPDATE public.applications
  SET    status     = 'enrolled',
         updated_at = NOW()
  WHERE  id = p_application_id;

  -- 10. Audit log
  INSERT INTO public.audit_logs (
    entity_type, entity_id, action, actor_id, metadata
  ) VALUES (
    'application',
    p_application_id,
    'admin_enroll',
    p_actor_id,
    jsonb_build_object(
      'from',           'ready_to_enroll',
      'to',             'enrolled',
      'enrollment_id',  v_enrollment_id,
      'delivery_model', v_program.delivery_model,
      'user_id',        v_app.user_id
    )
  );

  RETURN jsonb_build_object(
    'enrollment_id',  v_enrollment_id,
    'delivery_model', v_program.delivery_model,
    'user_id',        v_app.user_id
  );
END;
$function$
;

-- enroll_application(p_application_id uuid, p_actor_id uuid, p_source text): staging table -> provider_sessions_staging
CREATE OR REPLACE FUNCTION public.enroll_application(p_application_id uuid, p_actor_id uuid, p_source text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_app            RECORD;
  v_program        RECORD;
  v_ap_program     RECORD;
  v_enrollment_id  UUID;
  v_has_lms        BOOLEAN;
  v_stripe_paid    BOOLEAN;
BEGIN
  -- 1. Lock application row
  SELECT * INTO v_app
  FROM   public.applications
  WHERE  id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPLICATION_NOT_FOUND: %', p_application_id;
  END IF;

  -- 2. State gate (bypassed for stripe_repair source)
  IF p_source IS DISTINCT FROM 'stripe_repair' THEN
    IF v_app.status <> 'ready_to_enroll' THEN
      RAISE EXCEPTION 'INVALID_STATE: expected ready_to_enroll, got %', v_app.status;
    END IF;
  END IF;

  -- 3. User account gate
  IF v_app.user_id IS NULL THEN
    RAISE EXCEPTION 'NO_USER_ACCOUNT: application % has no user_id', p_application_id;
  END IF;

  -- 4. Stripe payment check (new — authoritative)
  SELECT EXISTS (
    SELECT 1 FROM public.provider_sessions_staging s
    WHERE s.application_id = p_application_id::text
      AND s.payment_status = 'paid'
  ) INTO v_stripe_paid;

  -- 5. Funding gate — Stripe OR verified funding OR WorkOne approval
  --    stripe_repair source requires Stripe evidence (cannot bypass payment)
  IF p_source = 'stripe_repair' THEN
    IF NOT v_stripe_paid THEN
      RAISE EXCEPTION 'STRIPE_REPAIR_NO_PAYMENT: no paid Stripe session for application %', p_application_id;
    END IF;
  ELSE
    IF NOT (
      v_stripe_paid
      OR v_app.funding_verified = TRUE
      OR v_app.payment_received_at IS NOT NULL
      OR (v_app.eligibility_status = 'approved' AND v_app.has_workone_approval = TRUE)
    ) THEN
      RAISE EXCEPTION 'FUNDING_NOT_VERIFIED: application % has no verified funding or Stripe payment', p_application_id;
    END IF;
  END IF;

  -- 6. Program gate
  SELECT * INTO v_program
  FROM   public.programs
  WHERE  slug = v_app.program_slug
  LIMIT  1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_PROGRAM: slug % not found', v_app.program_slug;
  END IF;

  IF v_program.delivery_model IS NULL THEN
    RAISE EXCEPTION 'PROGRAM_NOT_CONFIGURED: % has no delivery_model', v_app.program_slug;
  END IF;

  -- 7. LMS readiness gate (internal_lms only)
  IF v_program.delivery_model = 'internal_lms' THEN
    SELECT (
      EXISTS (
        SELECT 1 FROM public.training_courses
        WHERE  program_id = v_program.id AND is_active = TRUE
      )
      OR
      EXISTS (
        SELECT 1 FROM public.curriculum_lessons
        WHERE  program_id = v_program.id AND status = 'published'
      )
    ) INTO v_has_lms;

    IF NOT v_has_lms THEN
      RAISE EXCEPTION
        'LMS_NOT_READY: program % (delivery_model=internal_lms) has no active training_courses or published curriculum_lessons',
        v_app.program_slug;
    END IF;
  END IF;

  -- 8. Route by delivery model
  IF v_program.delivery_model = 'internal_lms' THEN
    SELECT id INTO v_ap_program
    FROM   public.apprenticeship_programs
    WHERE  slug = v_app.program_slug
    LIMIT  1;

    INSERT INTO public.program_enrollments (
      user_id, program_id, program_slug, email, full_name,
      amount_paid_cents, funding_source, status, enrollment_state,
      enrolled_at, source
    )
    VALUES (
      v_app.user_id,
      v_ap_program.id,
      v_app.program_slug,
      v_app.email,
      COALESCE(v_app.first_name, '') || ' ' || COALESCE(v_app.last_name, ''),
      0,
      COALESCE(v_app.funding_type, 'pending'),
      'active',
      'active',
      NOW(),
      COALESCE(p_source, 'admin_enroll')
    )
    ON CONFLICT (user_id, program_slug) DO UPDATE
      SET enrollment_state = 'active',
          status           = 'active',
          updated_at       = NOW()
    RETURNING id INTO v_enrollment_id;

  ELSE
    INSERT INTO public.external_program_enrollments (
      user_id, program_slug, email, full_name,
      delivery_model, status, enrolled_at
    )
    VALUES (
      v_app.user_id,
      v_app.program_slug,
      v_app.email,
      COALESCE(v_app.first_name, '') || ' ' || COALESCE(v_app.last_name, ''),
      v_program.delivery_model,
      'active',
      NOW()
    )
    ON CONFLICT (user_id, program_slug) DO UPDATE
      SET status     = 'active',
          updated_at = NOW()
    RETURNING id INTO v_enrollment_id;
  END IF;

  -- 9. Advance application status
  UPDATE public.applications
  SET    status     = 'enrolled',
         updated_at = NOW()
  WHERE  id = p_application_id;

  -- 10. Audit log
  INSERT INTO public.audit_logs (
    entity_type, entity_id, action, actor_id, metadata
  ) VALUES (
    'application',
    p_application_id,
    CASE WHEN p_source = 'stripe_repair' THEN 'stripe_repair_enroll' ELSE 'admin_enroll' END,
    p_actor_id,
    jsonb_build_object(
      'from',           v_app.status,
      'to',             'enrolled',
      'enrollment_id',  v_enrollment_id,
      'delivery_model', v_program.delivery_model,
      'user_id',        v_app.user_id,
      'source',         COALESCE(p_source, 'admin_enroll'),
      'stripe_paid',    v_stripe_paid
    )
  );

  RETURN jsonb_build_object(
    'enrollment_id',  v_enrollment_id,
    'delivery_model', v_program.delivery_model,
    'user_id',        v_app.user_id,
    'stripe_paid',    v_stripe_paid
  );
END;
$function$
;

-- upsert_stripe_session: staging table -> provider_sessions_staging (function renamed below)
CREATE OR REPLACE FUNCTION public.upsert_stripe_session(_session_id text, _payment_intent text, _email text, _amount integer, _currency text, _created_at timestamp with time zone, _application_id text, _program_slug text, _user_id text, _student_id text, _kind text, _raw jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.provider_sessions_staging (
    session_id, payment_intent, email, amount, currency,
    created_at, application_id, program_slug, user_id, student_id,
    kind, raw, updated_at
  )
  VALUES (
    _session_id, _payment_intent, _email, _amount, _currency,
    _created_at, _application_id, _program_slug, _user_id, _student_id,
    _kind, _raw, now()
  )
  ON CONFLICT (session_id) DO UPDATE SET
    payment_intent   = EXCLUDED.payment_intent,
    email            = EXCLUDED.email,
    amount           = EXCLUDED.amount,
    application_id   = EXCLUDED.application_id,
    program_slug     = EXCLUDED.program_slug,
    user_id          = EXCLUDED.user_id,
    student_id       = EXCLUDED.student_id,
    kind             = EXCLUDED.kind,
    raw              = EXCLUDED.raw,
    updated_at       = now();
END;
$function$
;

alter function public.upsert_stripe_session(_session_id text, _payment_intent text, _email text, _amount integer, _currency text, _created_at timestamp with time zone, _application_id text, _program_slug text, _user_id text, _student_id text, _kind text, _raw jsonb) rename to upsert_provider_session;

-- upsert_license_from_provider (replaces upsert_license_from_stripe; tenant_licenses columns -> provider_*)
CREATE FUNCTION public.upsert_license_from_provider(p_tenant_id uuid, p_provider_customer_id text, p_provider_subscription_id text, p_provider_price_id text, p_status text, p_plan_name text, p_current_period_start timestamp with time zone DEFAULT NULL::timestamp with time zone, p_current_period_end timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Service role required';
  end if;

  if p_status not in ('trialing', 'active', 'inactive', 'past_due', 'canceled') then
    raise exception 'Unsupported tenant license status: %', p_status;
  end if;

  insert into public.tenant_licenses (
    tenant_id,
    provider_customer_id,
    provider_subscription_id,
    provider_price_id,
    plan_name,
    status,
    current_period_start,
    current_period_end,
    updated_at
  ) values (
    p_tenant_id,
    p_provider_customer_id,
    p_provider_subscription_id,
    p_provider_price_id,
    coalesce(nullif(p_plan_name, ''), 'starter'),
    p_status,
    p_current_period_start,
    p_current_period_end,
    now()
  )
  on conflict (tenant_id) do update set
    provider_customer_id = excluded.provider_customer_id,
    provider_subscription_id = excluded.provider_subscription_id,
    provider_price_id = excluded.provider_price_id,
    plan_name = excluded.plan_name,
    status = excluded.status,
    current_period_start = coalesce(
      excluded.current_period_start,
      public.tenant_licenses.current_period_start
    ),
    current_period_end = coalesce(
      excluded.current_period_end,
      public.tenant_licenses.current_period_end
    ),
    updated_at = now();
end;
$function$
;

grant execute on function public.upsert_license_from_provider(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone) to service_role;

drop function public.upsert_license_from_stripe(p_tenant_id uuid, p_stripe_customer_id text, p_stripe_subscription_id text, p_stripe_price_id text, p_status text, p_plan_name text, p_current_period_start timestamp with time zone, p_current_period_end timestamp with time zone);

-- apply_provider_subscription_update (replaces apply_stripe_subscription_update; tenant_provider_customers + tenant_licenses -> provider_*)
CREATE FUNCTION public.apply_provider_subscription_update(p_provider_customer_id text, p_provider_subscription_id text, p_provider_price_id text, p_status text, p_current_period_start timestamp with time zone, p_current_period_end timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_tenant_id uuid;
begin
  select tenant_id into v_tenant_id
  from public.tenant_provider_customers
  where provider_customer_id = p_provider_customer_id;

  if v_tenant_id is null then
    raise exception 'No tenant found for provider_customer_id %', p_provider_customer_id;
  end if;

  update public.tenant_licenses
  set
    provider_customer_id = p_provider_customer_id,
    provider_subscription_id = p_provider_subscription_id,
    provider_price_id = coalesce(p_provider_price_id, provider_price_id),
    status = coalesce(p_status, status),
    current_period_start = p_current_period_start,
    current_period_end = p_current_period_end,
    updated_at = now()
  where tenant_id = v_tenant_id;
end;
$function$
;

grant execute on function public.apply_provider_subscription_update(text, text, text, text, timestamp with time zone, timestamp with time zone) to service_role;

drop function public.apply_stripe_subscription_update(p_stripe_customer_id text, p_stripe_subscription_id text, p_stripe_price_id text, p_status text, p_current_period_start timestamp with time zone, p_current_period_end timestamp with time zone);

-- =====================================================================
-- SECTION 5b: the one trigger whose UPDATE OF column list names a
-- renamed column (discovered by rehearsal): recreate it on the
-- provider column. Timing, event, and function are unchanged.
-- =====================================================================
drop trigger if exists trg_close_managed_trial_on_paid_subscription on public.organization_subscriptions;
create trigger trg_close_managed_trial_on_paid_subscription
  after insert or update of status, provider_subscription_id on public.organization_subscriptions
  for each row execute function close_managed_trial_on_paid_subscription();

-- =====================================================================
-- SECTION 6: defensive backfill (a no-op on the census-verified data;
-- guarantees convergence whenever this migration applies).
-- =====================================================================
update public.billing_migration_authorizations set legacy_provider_subscription_id = legacy_stripe_subscription_id where legacy_provider_subscription_id is null and legacy_stripe_subscription_id is not null;
update public.billing_schedules set legacy_provider_subscription_id = legacy_stripe_subscription_id where legacy_provider_subscription_id is null and legacy_stripe_subscription_id is not null;
update public.host_shop_applications set provider_session_id = stripe_session_id where provider_session_id is null and stripe_session_id is not null;
update public.licenses set provider_customer_id = stripe_customer_id where provider_customer_id is null and stripe_customer_id is not null;
update public.licenses set provider_subscription_id = stripe_subscription_id where provider_subscription_id is null and stripe_subscription_id is not null;
update public.managed_licenses set provider_customer_id = stripe_customer_id where provider_customer_id is null and stripe_customer_id is not null;
update public.managed_licenses set provider_subscription_id = stripe_subscription_id where provider_subscription_id is null and stripe_subscription_id is not null;
update public.nds_training_courses set provider_price_id = stripe_price_id where provider_price_id is null and stripe_price_id is not null;
update public.nds_training_courses set provider_product_id = stripe_product_id where provider_product_id is null and stripe_product_id is not null;
update public.organization_subscriptions set provider_customer_id = stripe_customer_id where provider_customer_id is null and stripe_customer_id is not null;
update public.organization_subscriptions set provider_subscription_id = stripe_subscription_id where provider_subscription_id is null and stripe_subscription_id is not null;
update public.program_enrollments set provider_checkout_session_id = stripe_checkout_session_id where provider_checkout_session_id is null and stripe_checkout_session_id is not null;
update public.program_enrollments set provider_payment_intent_id = stripe_payment_intent_id where provider_payment_intent_id is null and stripe_payment_intent_id is not null;
update public.store_prices set provider_price_id = stripe_price_id where provider_price_id is null and stripe_price_id is not null;
update public.tax_intake set provider_session_id = stripe_session_id where provider_session_id is null and stripe_session_id is not null;
update public.tenant_licenses set provider_customer_id = stripe_customer_id where provider_customer_id is null and stripe_customer_id is not null;
update public.tenant_licenses set provider_price_id = stripe_price_id where provider_price_id is null and stripe_price_id is not null;
update public.tenant_licenses set provider_subscription_id = stripe_subscription_id where provider_subscription_id is null and stripe_subscription_id is not null;
update public.tenant_provider_customers set provider_customer_id = stripe_customer_id where provider_customer_id is null and stripe_customer_id is not null;
update public.tenants set provider_customer_id = stripe_customer_id where provider_customer_id is null and stripe_customer_id is not null;
update public.tenants set provider_subscription_id = stripe_subscription_id where provider_subscription_id is null and stripe_subscription_id is not null;
update public.training_programs set provider_price_id = stripe_price_id where provider_price_id is null and stripe_price_id is not null;
update public.training_programs set provider_product_id = stripe_product_id where provider_product_id is null and stripe_product_id is not null;

-- =====================================================================
-- SECTION 7: drop the 23 converged stripe columns. Their indexes and
-- unique constraints drop with them; provider mirrors from SECTION 1
-- already carry the guarantees.
-- =====================================================================
alter table public.billing_migration_authorizations drop column if exists legacy_stripe_subscription_id;
alter table public.billing_schedules drop column if exists legacy_stripe_subscription_id;
alter table public.host_shop_applications drop column if exists stripe_session_id;
alter table public.licenses drop column if exists stripe_customer_id;
alter table public.licenses drop column if exists stripe_subscription_id;
alter table public.managed_licenses drop column if exists stripe_customer_id;
alter table public.managed_licenses drop column if exists stripe_subscription_id;
alter table public.nds_training_courses drop column if exists stripe_price_id;
alter table public.nds_training_courses drop column if exists stripe_product_id;
alter table public.organization_subscriptions drop column if exists stripe_customer_id;
alter table public.organization_subscriptions drop column if exists stripe_subscription_id;
alter table public.program_enrollments drop column if exists stripe_checkout_session_id;
alter table public.program_enrollments drop column if exists stripe_payment_intent_id;
alter table public.store_prices drop column if exists stripe_price_id;
alter table public.tax_intake drop column if exists stripe_session_id;
alter table public.tenant_licenses drop column if exists stripe_customer_id;
alter table public.tenant_licenses drop column if exists stripe_price_id;
alter table public.tenant_licenses drop column if exists stripe_subscription_id;
alter table public.tenant_provider_customers drop column if exists stripe_customer_id;
alter table public.tenants drop column if exists stripe_customer_id;
alter table public.tenants drop column if exists stripe_subscription_id;
alter table public.training_programs drop column if exists stripe_price_id;
alter table public.training_programs drop column if exists stripe_product_id;

-- =====================================================================
-- SECTION 8: postconditions -- fail the migration if any old name
-- survives or any new name is missing.
-- =====================================================================
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema='public' and (
      (table_name='billing_migration_authorizations' and column_name='legacy_stripe_subscription_id') or
      (table_name='billing_schedules' and column_name='legacy_stripe_subscription_id') or
      (table_name='host_shop_applications' and column_name='stripe_session_id') or
      (table_name='licenses' and column_name in ('stripe_customer_id','stripe_subscription_id')) or
      (table_name='managed_licenses' and column_name in ('stripe_customer_id','stripe_subscription_id')) or
      (table_name='nds_training_courses' and column_name in ('stripe_price_id','stripe_product_id')) or
      (table_name='organization_subscriptions' and column_name in ('stripe_customer_id','stripe_subscription_id')) or
      (table_name='program_enrollments' and column_name in ('stripe_checkout_session_id','stripe_payment_intent_id')) or
      (table_name='store_prices' and column_name='stripe_price_id') or
      (table_name='store_entitlements' and column_name='stripe_payment_intent_id') or
      (table_name='tax_intake' and column_name='stripe_session_id') or
      (table_name='tenant_licenses' and column_name in ('stripe_customer_id','stripe_price_id','stripe_subscription_id')) or
      (table_name='tenant_provider_customers' and column_name='stripe_customer_id') or
      (table_name='tenants' and column_name in ('stripe_customer_id','stripe_subscription_id')) or
      (table_name='training_programs' and column_name in ('stripe_price_id','stripe_product_id'))
    )) then
    raise exception 'rename postcondition failed: a retired stripe column survives';
  end if;
  if to_regclass('public.provider_sessions_staging') is null
     or to_regclass('public.tenant_provider_customers') is null
     or to_regclass('public.stripe_sessions_staging') is not null
     or to_regclass('public.tenant_stripe_customers') is not null then
    raise exception 'rename postcondition failed: table rename incomplete';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema='public' and table_name='store_entitlements'
                   and column_name='provider_payment_intent_id') then
    raise exception 'rename postcondition failed: store_entitlements.provider_payment_intent_id missing';
  end if;
  if to_regprocedure('public.upsert_license_from_provider(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone)') is null
     or to_regprocedure('public.apply_provider_subscription_update(text, text, text, text, timestamp with time zone, timestamp with time zone)') is null
     or to_regprocedure('public.upsert_license_from_stripe(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone)') is not null
     or to_regprocedure('public.apply_stripe_subscription_update(text, text, text, text, timestamp with time zone, timestamp with time zone)') is not null
     or exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                where n.nspname='public' and p.proname='upsert_stripe_session') then
    raise exception 'rename postcondition failed: function rename incomplete';
  end if;
end $$;
