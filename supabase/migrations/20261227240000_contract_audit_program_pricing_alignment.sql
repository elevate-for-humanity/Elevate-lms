-- Contract audit, Dec 27, 2026 (owner order: audit all contracts, verify
-- the team uses them). The legacy public.program_pricing table still
-- carried superseded copies of the owner's ruled terms, and the public
-- pricing API can serve it (fallback branch, and legacy schedule fields
-- when tuition matches the canonical programs row):
--   * cna at $1,800 / $630 deposit / monthly x4   (ruled $2,200, $600 deposit)
--   * hvac-technician at $4,995 / $1,748.25       (ruled $5,000, $1,000 deposit)
--   * nail-technician-apprenticeship at $5,000    (ruled $6,000)
--   * beauty payment_weeks 62                     (ruled 54 x $100 weekly)
--   * barber payment_weeks 50                     (live ruled schedule: 29 weekly)
--   * slug 'esthetician' at $4,575, served live by the pricing API as a
--     duplicate of the ruled $6,000 esthetician-apprenticeship program
--   * buy.stripe.com payment links stored in stripe_*_url AND
--     provider_*_url columns on the four apprenticeship rows. Stripe was
--     eradicated Dec 24, 2026 (billing is QuickBooks + PayPal only); the
--     pricing route already refuses to hand these links out, and this
--     migration removes the stored links themselves.
-- Every update is guarded on the exact stale value found in the audit, so
-- the migration is a no-op anywhere the row has already moved. Canonical
-- prices remain public.programs + lib/programs/program-pricing.ts; this
-- table is aligned to them, not the other way around.

update public.program_pricing
set stripe_deposit_url = null,
    stripe_full_url = null,
    provider_deposit_url = null,
    provider_full_url = null,
    updated_at = now()
where stripe_deposit_url is not null
   or stripe_full_url is not null
   or provider_deposit_url is not null
   or provider_full_url is not null;

update public.program_pricing
set tuition_cents = 220000,
    deposit_min_cents = 60000,
    deposit_default_cents = 60000,
    payment_weeks = 3,
    updated_at = now()
where program_slug = 'cna'
  and tuition_cents = 180000;

update public.program_pricing
set tuition_cents = 500000,
    deposit_min_cents = 100000,
    deposit_default_cents = 100000,
    payment_frequency = 'monthly',
    payment_weeks = 3,
    updated_at = now()
where program_slug = 'hvac-technician'
  and tuition_cents = 499500;

update public.program_pricing
set tuition_cents = 600000,
    payment_weeks = 54,
    updated_at = now()
where program_slug = 'nail-technician-apprenticeship'
  and tuition_cents = 500000;

update public.program_pricing
set payment_weeks = 54,
    updated_at = now()
where program_slug in ('cosmetology-apprenticeship', 'esthetician-apprenticeship')
  and payment_weeks = 62;

update public.program_pricing
set payment_weeks = 29,
    updated_at = now()
where program_slug = 'barber-apprenticeship'
  and payment_weeks = 50;

update public.program_pricing
set active = false,
    updated_at = now()
where program_slug = 'esthetician'
  and tuition_cents = 457500
  and active = true;
