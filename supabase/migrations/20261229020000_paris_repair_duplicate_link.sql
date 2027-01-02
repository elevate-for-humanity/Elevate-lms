-- Duplicate close-and-link for the PARIS repair ledger (owner ruling,
-- Dec 28, 2026: fix the 54-row duplicate group entirely safely --
-- close-and-link, never counted twice, never deleted).
--
-- Until this migration, paris_code_repairs had no row-to-row link.
-- The Dec 27 reconciliation proved a group of 54 verified rows are
-- one repair filed 54 times under unique fingerprints with identical
-- goal text (md5 9eb5c8541e8a3773b774f26f59313a4b, 392 chars), and
-- every one of them counted toward the verified total. The schema
-- offered no non-destructive closure: the status CHECK has no
-- duplicate status, the archive path refuses rows without a
-- release_sha (all 54 have NULL), and no code path transitions a
-- verified row anywhere.
--
-- This migration adds the link only. A duplicate row points at its
-- surviving original in duplicate_of_repair_id; its status stays
-- 'verified' (history preserved, never re-labelled failed, never
-- deleted), and the counting rule that ships with this change -- a
-- row counts toward verified totals only when duplicate_of_repair_id
-- is null -- makes the survivor count once. The link is the closure.
--
-- Additive and reversible: dropping the column restores the prior
-- counting exactly. The Dec 27 superseded rule is untouched: nothing
-- here moves any row into or out of 'verified', and no superseded
-- repair can close as verified through this column.

alter table public.paris_code_repairs
  add column if not exists duplicate_of_repair_id uuid
    references public.paris_code_repairs(id);

create index if not exists paris_code_repairs_duplicate_of_idx
  on public.paris_code_repairs(duplicate_of_repair_id)
  where duplicate_of_repair_id is not null;
