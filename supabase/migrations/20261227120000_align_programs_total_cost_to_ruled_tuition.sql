-- programs.total_cost alignment (owner ruling, Dec 27, 2026):
-- total_cost means the FULL RULED TUITION — not a net-of-funding figure.
-- The catalog source of ruled tuition is programs.price: billing and
-- display share one precedence, price ?? tuition ?? total_cost
-- (lib/enrollment/application-payment.ts, lib/programs/catalog-tuition.ts),
-- so total_cost is fallback-only and no charge or displayed price reads
-- it today. This is a data-hygiene alignment at the root: every row
-- whose total_cost disagrees with price is set to price, including rows
-- where total_cost is NULL and price is set. One row has price NULL
-- (youth-culinary-apprenticeship, total_cost 0): it aligns to NULL,
-- matching price; its tuition column (1800) still carries the ruled
-- figure and is reached before total_cost in the precedence, so no
-- consumer behavior changes on any row.
update public.programs
set total_cost = price
where total_cost is distinct from price;
