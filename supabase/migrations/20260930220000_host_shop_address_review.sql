alter table public.shops
  add column if not exists address_review_status text,
  add column if not exists address_review_note text,
  add column if not exists address_reviewed_at timestamptz,
  add column if not exists address_reviewed_by uuid;

-- Replay guard (2027-01-02): shops_address_review_status_check already
-- exists on the production-shaped database with this exact definition
-- (verified in pg_constraint; the applied twin 20260930214546 created
-- it), so the unguarded ADD fails with 42710. It is added only when
-- absent; where absent, the original statement runs unchanged.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.shops'::regclass
      and conname = 'shops_address_review_status_check'
  ) then
    alter table public.shops
      add constraint shops_address_review_status_check
      check (address_review_status is null or address_review_status in ('confirmed', 'correction_requested'));
  end if;
end $$;
