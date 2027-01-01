-- Drop the retired Stripe schema (owner ruling, Dec 30, 2026).
--
-- History: Stripe was retired as a billing provider on Dec 24, 2026
-- (billing is QuickBooks + PayPal only). The machinery went then; the
-- schema naming stayed. Commit dd75f31c repointed every live runtime
-- reference to the provider_* twin columns. The owner then ruled:
-- "Yes drop the Stripe columns once the code is repointed."
--
-- SEQUENCING (binding): apply ONLY after a serving build containing
-- dd75f31c is verified on the services' /api/health surfaces. The
-- previously serving build's enrollment writer still wrote
-- program_enrollments.stripe_checkout_session_id; dropping any of this
-- schema ahead of that build is a production break.
--
-- Census (production reads, Dec 31, 2026, project cuxzzpsyufcewtmicszk):
-- 201 stripe_* columns across 113 public tables. This migration drops
-- 164 of them across 93 tables, plus 4 historical Stripe tables and 2
-- dead Stripe-era functions. Dropped-table row counts at census:
-- stripe_price_enrollment_map 54, stripe_webhook_events 245,
-- stripe_event_log 0, processed_stripe_events 1. Data-bearing dropped
-- columns (non-NULL counts at census; all are historical identifiers
-- of the retired provider): barber_payments.stripe_invoice_id 3,
-- barber_subscriptions.stripe_customer_id 5,
-- barber_subscriptions.stripe_subscription_id 1,
-- billing_authorizations.stripe_checkout_session_id 1,
-- billing_authorizations.stripe_customer_id 1,
-- billing_authorizations.stripe_payment_method_id 1,
-- billing_authorizations.stripe_subscription_id 1,
-- billing_events.stripe_invoice_id 2, license_events.stripe_event_id 1,
-- nds_cdl_included_courses.stripe_product_id 5,
-- payment_logs.stripe_session_id 1, products.stripe_deposit_price_id 6,
-- program_enrollments.stripe_customer_id 7,
-- program_enrollments.stripe_subscription_id 2,
-- program_enrollments.stripe_subscription_status 2,
-- program_holder_payouts.stripe_account_type 8,
-- shop_products.stripe_price_id 10, shop_products.stripe_product_id 10,
-- store_products.stripe_product_id 5,
-- user_billing_customers.stripe_customer_id 2.
-- Every other dropped column was verified 100% NULL, with zero runtime
-- references in main at dd75f31c-or-later and no dependent view,
-- function, trigger, policy, or FK target (pg_depend / pg_views /
-- pg_proc / pg_policy sweeps, Dec 31, 2026).
--
-- Deliberately NOT dropped (named, with the live dependency that keeps
-- each one): licenses / tenants / tenant_licenses stripe columns and
-- the tenant_stripe_customers table (licensing session-adapter cluster
-- -- lib/licensing/*, upsert_license_from_stripe,
-- apply_stripe_subscription_update; separate batch);
-- store_entitlements.stripe_payment_intent_id (live refund filter in
-- lib/entitlements/revoke.ts, no provider twin);
-- stripe_sessions_staging (live readers: learner + admin dashboard
-- loaders, enroll_application, v_enrolled_not_paid,
-- v_paid_not_enrolled);
-- program_enrollments.stripe_checkout_session_id /
-- stripe_payment_intent_id (the two views above select and join on
-- them); host_shop_applications.stripe_session_id
-- (capture_domain_orchestration_event_v1 trigger reads it on approval);
-- organization_subscriptions + managed_licenses stripe columns
-- (close_managed_trial_on_paid_subscription trigger reads/writes them);
-- tax_intake.stripe_session_id (tax_intake_sanitize_insert trigger
-- writes it); billing_schedules.legacy_stripe_subscription_id +
-- billing_migration_authorizations.legacy_stripe_subscription_id
-- (settle_paid_implementation_order reads it; the Admin billing
-- schedules route writes it); training_programs.stripe_price_id /
-- stripe_product_id (program_catalog view selects them);
-- nds_training_courses.stripe_price_id / stripe_product_id
-- (nds_course_catalog view selects them); store_prices.stripe_price_id
-- (store_subscription_pricing view selects it);
-- webhook_events_processed_stripe_archive (the deliberate forensic
-- archive created by 20261229150000_retire_stripe_webhook_events).
--
-- Companion change at apply time: remove the stripe_webhook_events
-- entry from lib/pre-auth-tables.ts in the same release that applies
-- this migration (the table it names is dropped here).
--
-- Replay safety: every statement is IF EXISTS; the reviewed-migration
-- rehearsal can replay this against any schema state.

-- Dead Stripe-era functions (zero callers in the repo; their only
-- targets are dropped below).
drop function if exists public.lookup_stripe_enrollment_map(text, text);
drop function if exists public.upsert_store_subscription(uuid, text, text, text, text, boolean, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, jsonb);

-- Historical Stripe tables (row counts in the header census).
drop table if exists public.stripe_price_enrollment_map;
drop table if exists public.stripe_webhook_events;
drop table if exists public.stripe_event_log;
drop table if exists public.processed_stripe_events;

-- Dead stripe_* columns, one ALTER per table.

alter table public.addon_subscriptions drop column if exists stripe_subscription_item_id;
alter table public.application_payments drop column if exists stripe_payment_intent, drop column if exists stripe_session_id;
alter table public.applications drop column if exists stripe_payment_intent_id, drop column if exists stripe_session_id;
alter table public.barber_payments drop column if exists stripe_invoice_id, drop column if exists stripe_subscription_id;
alter table public.barber_subscriptions drop column if exists stripe_checkout_session_id, drop column if exists stripe_customer_id, drop column if exists stripe_subscription_id;
alter table public.billing_accounts drop column if exists stripe_account_id;
alter table public.billing_authorizations drop column if exists stripe_checkout_session_id, drop column if exists stripe_customer_id, drop column if exists stripe_payment_method_id, drop column if exists stripe_subscription_id;
alter table public.billing_events drop column if exists stripe_invoice_id, drop column if exists stripe_payment_intent;
alter table public.booth_rental_agreements drop column if exists stripe_customer_id, drop column if exists stripe_session_id;
alter table public.booth_rental_subscriptions drop column if exists stripe_customer_id, drop column if exists stripe_session_id, drop column if exists stripe_subscription_id;
alter table public.career_course_purchases drop column if exists stripe_payment_id, drop column if exists stripe_session_id;
alter table public.career_courses drop column if exists stripe_price_id, drop column if exists stripe_product_id;
alter table public.community_member_access drop column if exists stripe_subscription_id;
alter table public.community_membership_plans drop column if exists stripe_offer_id;
alter table public.cosmetology_subscriptions drop column if exists stripe_checkout_session_id, drop column if exists stripe_customer_id, drop column if exists stripe_subscription_id;
alter table public.coupon_redemptions drop column if exists stripe_coupon_id;
alter table public.course_commerce drop column if exists stripe_price_id;
alter table public.credentials drop column if exists stripe_price_id, drop column if exists stripe_product_id;
alter table public.customer_billing drop column if exists stripe_customer_id;
alter table public.digital_purchases drop column if exists stripe_payment_intent_id, drop column if exists stripe_session_id;
alter table public.donation_tiers drop column if exists stripe;
alter table public.donations drop column if exists stripe_checkout_session_id, drop column if exists stripe_payment_intent_id, drop column if exists stripe_session_id, drop column if exists stripe_subscription_id;
alter table public.enrollment_v2_applications drop column if exists stripe_payment_intent_id, drop column if exists stripe_session_id;
alter table public.exam_authorizations drop column if exists stripe_payment_id;
alter table public.exam_fee_charges drop column if exists stripe_invoice_id, drop column if exists stripe_payment_id;
alter table public.exam_fee_payments drop column if exists stripe_charge_id, drop column if exists stripe_payment_intent;
alter table public.exam_funding_authorizations drop column if exists stripe_checkout_session_id, drop column if exists stripe_payment_intent_id;
alter table public.external_course_completions drop column if exists stripe_session_id;
alter table public.funding_payments drop column if exists stripe_checkout_session_id, drop column if exists stripe_payment_intent_id;
alter table public.host_shop_applications drop column if exists stripe_payment_intent_id;
alter table public.host_shop_partnerships drop column if exists stripe_customer_id, drop column if exists stripe_subscription_id;
alter table public.hsi_enrollment_queue drop column if exists stripe_payment_intent, drop column if exists stripe_session_id;
alter table public.id_verifications drop column if exists stripe_verification_session_id;
alter table public.impact_statistics drop column if exists stripe;
alter table public.implementation_orders drop column if exists stripe_checkout_session_id, drop column if exists stripe_customer_id, drop column if exists stripe_payment_intent_id;
alter table public.individual_licenses drop column if exists stripe_customer_id;
alter table public.invoices drop column if exists stripe_invoice_id;
alter table public.license_events drop column if exists stripe_event_id;
alter table public.license_purchases drop column if exists stripe_checkout_session_id, drop column if exists stripe_payment_intent_id;
alter table public.marketplace_products drop column if exists stripe_price_id;
alter table public.marketplace_sales drop column if exists stripe_payment_intent_id, drop column if exists stripe_session_id;
alter table public.micro_class_enrollments drop column if exists stripe_price_id, drop column if exists stripe_session_id;
alter table public.microcourse_order_items drop column if exists stripe_price_id;
alter table public.microcourse_orders drop column if exists stripe_charge_id, drop column if exists stripe_checkout_session_id, drop column if exists stripe_payment_intent_id;
alter table public.microcourse_providers drop column if exists stripe_account_id;
alter table public.microcourse_settlement_ledger drop column if exists stripe_event_id, drop column if exists stripe_object_id;
alter table public.microcourses drop column if exists stripe_price_id, drop column if exists stripe_product_id;
alter table public.nds_cdl_included_courses drop column if exists stripe_product_id;
alter table public.nds_course_purchases drop column if exists stripe_payment_intent_id, drop column if exists stripe_session_id;
alter table public.orders drop column if exists stripe_session_id;
alter table public.organization_addons drop column if exists stripe_subscription_item_id;
alter table public.organization_payment_accounts drop column if exists stripe_account_id;
alter table public.partner_courses drop column if exists stripe_price_id;
alter table public.partner_lms_courses drop column if exists stripe_price_id;
alter table public.partner_lms_providers drop column if exists stripe_connect_account_id;
alter table public.payment_logs drop column if exists stripe_customer_id, drop column if exists stripe_payment_id, drop column if exists stripe_payment_intent_id, drop column if exists stripe_session_id, drop column if exists stripe_subscription_id;
alter table public.payment_methods drop column if exists stripe_payment_method_id;
alter table public.payment_records drop column if exists stripe_payment_intent_id;
alter table public.payment_transactions drop column if exists stripe_charge_id, drop column if exists stripe_payment_intent_id;
alter table public.payments drop column if exists stripe_customer_id, drop column if exists stripe_payment_intent_id;
alter table public.products drop column if exists stripe_deposit_price_id, drop column if exists stripe_price_id, drop column if exists stripe_product_id;
alter table public.profiles drop column if exists stripe_customer_id;
alter table public.program_enrollments drop column if exists stripe_customer_id, drop column if exists stripe_session_id, drop column if exists stripe_subscription_id, drop column if exists stripe_subscription_status;
alter table public.program_external_courses drop column if exists stripe_price_id, drop column if exists stripe_product_id;
alter table public.program_holder_payout_transactions drop column if exists stripe_transfer_id;
alter table public.program_holder_payouts drop column if exists last_stripe_sync_at, drop column if exists stripe_account_id, drop column if exists stripe_account_type;
alter table public.program_holder_verification drop column if exists stripe_verification_session_id;
alter table public.program_pricing drop column if exists stripe_deposit_url, drop column if exists stripe_full_url;
alter table public.provisioning_jobs drop column if exists stripe_event_id;
alter table public.purchases drop column if exists stripe_session_id;
alter table public.shop_products drop column if exists stripe_price_id, drop column if exists stripe_product_id;
alter table public.store_orders drop column if exists stripe_session_id;
alter table public.store_products drop column if exists stripe_product_id;
alter table public.store_subscriptions drop column if exists stripe_customer_id, drop column if exists stripe_price_id, drop column if exists stripe_subscription_id;
alter table public.student_enrollments drop column if exists stripe_checkout_session_id;
alter table public.student_payments drop column if exists stripe_invoice_id, drop column if exists stripe_subscription_id;
alter table public.subscription_invoices drop column if exists stripe_invoice_id;
alter table public.subscriptions drop column if exists stripe_customer_id, drop column if exists stripe_subscription_id;
alter table public.tax_payments drop column if exists stripe_checkout_session_id, drop column if exists stripe_customer_id, drop column if exists stripe_payment_intent_id;
alter table public.tenant_orders drop column if exists stripe_account_id, drop column if exists stripe_checkout_session_id, drop column if exists stripe_payment_intent_id, drop column if exists stripe_subscription_id;
alter table public.tenant_subscriptions drop column if exists stripe_customer_id, drop column if exists stripe_subscription_id;
alter table public.testing_appointments drop column if exists stripe_payment_intent;
alter table public.training_enrollments drop column if exists stripe_checkout_session_id;
alter table public.training_programs drop column if exists stripe_deposit_price_id, drop column if exists stripe_full_price_id;
alter table public.trial_signups drop column if exists stripe_customer_id, drop column if exists stripe_subscription_id;
alter table public.tuition_payments drop column if exists stripe_invoice_id, drop column if exists stripe_session_id, drop column if exists stripe_subscription_id;
alter table public.tuition_subscriptions drop column if exists stripe_subscription_id;
alter table public.user_app_subscriptions drop column if exists stripe_customer_id, drop column if exists stripe_subscription_id;
alter table public.user_billing_customers drop column if exists stripe_customer_id, drop column if exists stripe_default_payment_method_id;
alter table public.user_entitlements drop column if exists stripe_payment_id;
alter table public.vendor_accounts drop column if exists stripe_connected_account_id;
alter table public.vendor_payouts drop column if exists stripe_payment_intent_id, drop column if exists stripe_transfer_id;
alter table public.website_domains drop column if exists stripe_checkout_session_id;
