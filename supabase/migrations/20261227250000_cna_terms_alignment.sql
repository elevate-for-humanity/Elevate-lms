-- CNA terms alignment, Dec 27, 2026 (owner ruling, same day): CNA
-- self-pay is a $550 deposit + 3 monthly payments of $550 on the ruled
-- $2,200 tuition ($550 + 3 x $550 = $2,200 exactly).
--
-- The Dec 27 contract-audit migration (20261227240000) aligned this
-- legacy row's deposit fields to the $600 figure the static catalog
-- then declared. The owner's ruling later that day settled the shape
-- for the billing flow's terms -- $550 + 3 monthly -- which the live
-- checkout already billed (deposit-policy's quarter rule on $2,200).
-- The ruling is now explicit in lib/programs/deposit-policy.ts and
-- lib/programs/installment-terms.ts; this migration aligns the legacy
-- public.program_pricing row to the same terms, because the public
-- pricing API serves this row's payment_frequency / payment_weeks /
-- legacy deposit fields when its tuition matches the canonical
-- programs row.
--
-- Guarded on the exact current values, so it is a no-op anywhere the
-- row has already moved. Existing students are untouched: this changes
-- only the published quote terms for new CNA enrollments; no
-- enrollment, payment plan, schedule, or invoice is modified.

update public.program_pricing
set deposit_min_cents = 55000,
    deposit_default_cents = 55000,
    payment_frequency = 'monthly',
    payment_weeks = 3,
    updated_at = now()
where program_slug = 'cna'
  and tuition_cents = 220000
  and deposit_min_cents = 60000
  and deposit_default_cents = 60000;
