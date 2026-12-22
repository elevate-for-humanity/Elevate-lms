-- Apprenticeships are self-pay. The deposit is a flat $600 — never a percentage of tuition
-- ("setup fee" and the 35% default are retired).
--
-- Corrects the seeded defaults from 20260427000007_program_pricing.sql, where
-- deposit_default_cents was 35% of tuition (barber $1,743) and deposit_min_cents was $600.
--
-- Only rows still carrying the 35% default are rewritten. The nail-technician row already
-- records the $600 deposit confirmation (2026-11-07) and its note must stay intact.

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
)
AND deposit_default_cents <> 60000;

-- Normalize any note still phrased "Deposit = 35% of tuition." that the REPLACE above
-- did not catch — literal "Deposit = 35%" only, so the "35-percent" wording in the
-- nail-technician confirmation note is not matched.

UPDATE public.program_pricing
SET notes = 'Registered apprenticeship. Self-pay. $600 deposit, then weekly payments.'
WHERE program_slug IN (
  'barber-apprenticeship',
  'cosmetology-apprenticeship',
  'nail-technician-apprenticeship',
  'esthetician-apprenticeship'
)
AND notes ILIKE '%Deposit = 35%';