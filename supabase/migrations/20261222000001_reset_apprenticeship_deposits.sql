-- Apprenticeships are self-pay. The deposit is a flat $600 — never a percentage of tuition
-- ("setup fee" and the 35% default are retired).
--
-- Corrects the seeded defaults from 20260427000007_program_pricing.sql, where
-- deposit_default_cents was 35% of tuition (barber $1,743) and deposit_min_cents was $600.

UPDATE public.program_pricing
SET
  deposit_min_cents     = 60000,
  deposit_default_cents = 60000,
  notes = REPLACE(notes, 'Deposit = 35% of tuition.', 'Deposit = $600, then weekly payments.')
WHERE program_slug IN (
  'barber-apprenticeship',
  'cosmetology-apprenticeship',
  'nail-technician-apprenticeship',
  'esthetician-apprenticeship'
);

-- Notes currently read "<n>-hour apprenticeship. Deposit = 35% of tuition." — make the
-- correction explicit for any row whose note did not match the exact string above.
UPDATE public.program_pricing
SET notes = 'Registered apprenticeship. Self-pay. $600 deposit, then weekly payments.'
WHERE program_slug IN (
  'barber-apprenticeship',
  'cosmetology-apprenticeship',
  'nail-technician-apprenticeship',
  'esthetician-apprenticeship'
)
AND notes ILIKE '%35%';
