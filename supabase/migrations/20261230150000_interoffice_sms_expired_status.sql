-- Fix program A-36 (Dec 30, 2026): the interoffice SMS outbox status
-- CHECK has no terminal state for rows an operator cleanup has already
-- expired. 878 rows were expired by the operator-approved cleanup of
-- 2026-11-25 ("stale duplicate interoffice alerts") but had to be left in
-- 'review_required', so every census since has counted dead rows as
-- parked work awaiting a human. Add 'expired' as a terminal status so
-- expired rows can be recorded as what they are. The anti-double-send
-- protection is unchanged: 'review_required' still holds any send whose
-- outcome could not be confirmed, and the processor still never
-- resurrects held rows.
ALTER TABLE public.interoffice_sms_outbox
  DROP CONSTRAINT IF EXISTS interoffice_sms_outbox_status_check;
ALTER TABLE public.interoffice_sms_outbox
  ADD CONSTRAINT interoffice_sms_outbox_status_check
  CHECK (status = ANY (ARRAY['pending', 'processing', 'accepted', 'review_required', 'expired']));
