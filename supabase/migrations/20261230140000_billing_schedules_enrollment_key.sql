-- Billing schedules: give every schedule a real enrollment key.
--
-- Root cause (Dec 30, 2026 line-by-line fix program, item J-02): billing
-- schedules were keyed only by (provider, customer_external_key,
-- canonical_product_key), and the canonical key format itself varies across
-- eras ('program-installments-<program uuid>' vs '<slug>-weekly-tuition').
-- The enrollment id existed only inside fulfillment_payload, so no query
-- could reliably answer "which enrollments with a balance have no live
-- schedule" — the journeys audit's 58-enrollments-vs-8-schedules comparison
-- could not even be audited cleanly, and two careful recounts in the fix
-- program disagreed with each other before the payload join settled it.
--
-- This adds the column, indexes it, and backfills it from the payload the
-- writers already store. Writers set the column directly from now on
-- (checkout upsert + ensure-program-installment-schedule).

alter table public.billing_schedules
  add column if not exists enrollment_id uuid;

create index if not exists billing_schedules_enrollment_id_idx
  on public.billing_schedules (enrollment_id);

update public.billing_schedules
set enrollment_id = (fulfillment_payload->>'enrollment_id')::uuid
where enrollment_id is null
  and fulfillment_payload->>'enrollment_id'
      ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
