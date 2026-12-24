-- Remove Stripe from every live provider constraint (owner directive, Dec 24, 2026:
-- "Stripe should be in our systems nowhere." Stripe closed Elevate's account;
-- billing runs on QuickBooks and PayPal only.)
--
-- ============================================================================
-- DATA GATE — READ BEFORE APPLYING
-- ============================================================================
-- Narrowing a CHECK constraint validates existing rows. If any row in the
-- tables below still carries the retired provider value, that ALTER will
-- FAIL and the migration stops. Those historical rows are ELIZABETH'S
-- DECISION: never rewrite a historical invoice/record provider value to make
-- this migration pass.
--
-- Live-data check run Dec 24, 2026 (read-only probe, run twice, agreed):
--   * public.billing_invoices: 95 rows, ALL provider='quickbooks',
--     ZERO provider='stripe' rows  -> gate CLEAR for billing_invoices.
--   * public.user_app_subscriptions: billing_provider values are only
--     'manual' (1 row) and NULL (9 rows), ZERO 'stripe' -> gate CLEAR.
-- Not probed in that pass (apply will surface any violation as a failure,
-- which is the intended stop): billing_schedules.provider,
-- licenses.billing_provider, subscriptions.billing_provider,
-- program_enrollments.billing_provider (kept NOT VALID below, mirroring
-- their original 20260911090000 form, so historical rows cannot block),
-- webhook_events_processed.provider (historical webhook rows recorded
-- under the retired provider would block this one statement; if it fails,
-- leave the constraint as-is and bring the rows to Elizabeth).
-- ============================================================================
--
-- Constraints narrowed here (every live-schema provider constraint/enum the
-- Dec 24, 2026 inventory found still admitting the retired provider):
--   billing_invoices_provider_check            -> ('quickbooks','paypal')
--   billing_schedules_provider_check           -> ('quickbooks','paypal')
--   user_app_subscriptions_billing_provider_check
--                                              -> (NULL,'quickbooks','paypal','manual')
--   licenses_billing_provider_check            -> (NULL,'quickbooks','paypal') NOT VALID
--   subscriptions_billing_provider_check       -> (NULL,'quickbooks','paypal') NOT VALID
--   program_enrollments_billing_provider_check -> (NULL,'quickbooks','paypal') NOT VALID
--   webhook_events_processed_provider_check    -> drops 'stripe' from the
--      webhook provider list (sezzle/affirm/jotform/calendly/resend/
--      sendgrid-inbound unchanged)
--
-- Deliberately NOT changed here: plpgsql function bodies that validate a
-- provider argument against ('quickbooks','stripe') (migrations
-- 20261031165408, 20261206212100). Those function bodies are fingerprinted
-- by the platform's own repair verification; rewriting them is a separate,
-- separately verified change. Column/table names containing the retired
-- provider's name (stripe_customer_id, stripe_sessions_staging, ...) are
-- live schema identifiers and are likewise a separate coordinated rename.

alter table public.billing_invoices
  drop constraint if exists billing_invoices_provider_check;
alter table public.billing_invoices
  add constraint billing_invoices_provider_check
  check (provider in ('quickbooks', 'paypal'));

alter table public.billing_schedules
  drop constraint if exists billing_schedules_provider_check;
alter table public.billing_schedules
  add constraint billing_schedules_provider_check
  check (provider in ('quickbooks', 'paypal'));

alter table public.user_app_subscriptions
  drop constraint if exists user_app_subscriptions_billing_provider_check;
alter table public.user_app_subscriptions
  add constraint user_app_subscriptions_billing_provider_check
  check (billing_provider is null or billing_provider in ('quickbooks', 'paypal', 'manual'));

alter table public.licenses
  drop constraint if exists licenses_billing_provider_check;
alter table public.licenses
  add constraint licenses_billing_provider_check
  check (billing_provider is null or billing_provider in ('quickbooks', 'paypal')) not valid;

alter table public.subscriptions
  drop constraint if exists subscriptions_billing_provider_check;
alter table public.subscriptions
  add constraint subscriptions_billing_provider_check
  check (billing_provider is null or billing_provider in ('quickbooks', 'paypal')) not valid;

alter table public.program_enrollments
  drop constraint if exists program_enrollments_billing_provider_check;
alter table public.program_enrollments
  add constraint program_enrollments_billing_provider_check
  check (billing_provider is null or billing_provider in ('quickbooks', 'paypal')) not valid;

alter table public.webhook_events_processed
  drop constraint if exists webhook_events_processed_provider_check;
alter table public.webhook_events_processed
  add constraint webhook_events_processed_provider_check
  check (provider in ('sezzle', 'affirm', 'jotform', 'calendly', 'resend', 'sendgrid-inbound'));
