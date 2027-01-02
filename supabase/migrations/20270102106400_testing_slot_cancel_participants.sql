-- Fix: cancelling a booking must release every seat it reserved.
-- The original decrement_slot_on_cancel (20260604000009) subtracted exactly
-- 1 seat regardless of participant_count, so cancelling an organization /
-- cohort booking left the session's booked_count overstated and its
-- remaining seats unbookable. Release OLD.participant_count seats instead.
CREATE OR REPLACE FUNCTION public.decrement_slot_on_cancel()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('cancelled') AND OLD.status NOT IN ('cancelled') AND OLD.slot_id IS NOT NULL THEN
    UPDATE public.testing_slots
    SET booked_count = GREATEST(0, booked_count - COALESCE(OLD.participant_count, 1)),
        updated_at   = now()
    WHERE id = OLD.slot_id;
  END IF;
  RETURN NEW;
END;
$$;
