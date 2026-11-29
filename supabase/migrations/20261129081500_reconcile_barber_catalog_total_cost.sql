-- The published Barber program has canonical price and tuition of $4,980,
-- but its legacy total_cost was left at zero. Reconcile only that known row
-- and only while the observed inconsistent values still hold. Do not modify
-- invoices, enrollments, payments, funding, approvals, or other programs.
UPDATE public.programs
SET total_cost = price
WHERE id = '5ff21fcb-1968-41fd-99d3-37d69a31bd5c'::uuid
  AND slug = 'barber-apprenticeship'
  AND price = 4980
  AND tuition = 4980
  AND total_cost = 0
  AND is_free = false
  AND published = true
  AND is_active = true;
