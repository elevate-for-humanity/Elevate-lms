-- programs.price alignment to the owner's RULED prices (ruling of Dec 24, 2026,
-- recorded in MEMORY.md "Prices ruled by Elizabeth"): Medical Assistant $5,000,
-- Phlebotomy $1,500. Production carried price 5565 / 4750 on the active canonical
-- rows (slugs medical-assistant, phlebotomy), and the Dec 27 total_cost alignment
-- (20261227120000) had followed those wrong prices, so total_cost is realigned in
-- the same statements per the Dec 27 ruling (total_cost = the full ruled tuition,
-- following price). Every other program in the ruled set already reads its ruled
-- price on its active canonical row (verified by full read of all 101 rows,
-- Dec 27). The guards make this migration idempotent and ensure it can only ever
-- touch a row still carrying the exact stale values. tuition is deliberately NOT
-- changed: it is not a ruled field (same treatment as business-administration's
-- price/tuition gap), and every consumer resolves price ?? tuition ?? total_cost,
-- price first (verified live: the pricing API returns the price column's value).
update public.programs
set price = 5000, total_cost = 5000
where slug = 'medical-assistant'
  and is_active
  and price = 5565;

update public.programs
set price = 1500, total_cost = 1500
where slug = 'phlebotomy'
  and is_active
  and price = 4750;
