-- ITIN support for secure_identity (Elizabeth order, Dec 18 2026).
-- Applicants may present an ITIN instead of an SSN. The number itself is
-- still stored only as hash + last4; this column records WHICH kind of
-- number it is so downstream reporting never mistakes an ITIN for an SSN.
ALTER TABLE public.secure_identity
  ADD COLUMN IF NOT EXISTS tax_id_type TEXT
  CHECK (tax_id_type IN ('ssn', 'itin'));
-- Existing rows predate the distinction and were collected as SSNs.
UPDATE public.secure_identity SET tax_id_type = 'ssn' WHERE tax_id_type IS NULL;
