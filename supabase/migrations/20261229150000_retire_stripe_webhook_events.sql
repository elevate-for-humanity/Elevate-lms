-- Retire the 3 historical 'stripe' rows in webhook_events_processed and
-- narrow its provider check (owner ruling, Dec 29, 2026).
--
-- History: migration 20261224200000_remove_stripe_provider.sql narrowed
-- every live provider constraint to ('quickbooks','paypal') except this
-- table's. A live-data probe (read twice, agreed) found 1,069
-- 'sendgrid-inbound' rows and 3 historical 'stripe' rows here, so
-- narrowing webhook_events_processed_provider_check at that time would
-- have failed on those rows. The 3 rows were left untouched as
-- Elizabeth's decision; on Dec 29, 2026 she ruled: retire the stripe
-- rows and put in the new rows we already have.
--
-- What these rows are: claim/dedup markers in the append-only webhook
-- event ledger — provider, event_id, event_type, a status lifecycle,
-- timestamps and small metadata. There is no payload column and no
-- fulfillment record in this table. No live code can claim, finalize,
-- or decide from a 'stripe' row: the WebhookProvider type in
-- lib/webhooks/event-tracker.ts excludes Stripe and no Stripe webhook
-- handler exists. The only readers are time-windowed webhook-health
-- aggregates and an admin list.
--
-- Mechanism — archive, then delete (the snapshot-before-drop pattern of
-- 20261224160000_milady_columns_retirement.sql): the rows are first
-- copied verbatim into public.webhook_events_processed_stripe_archive,
-- so the forensic record this ledger exists to keep survives intact;
-- only then are they removed from the live table and the provider
-- check narrowed to the current provider set — the 20260912145034 list
-- with 'stripe' removed, mirroring what 20261224200000 did for the six
-- other provider constraints.
--
-- Defensive by design:
-- * A census guard refuses to proceed unless the number of 'stripe'
--   rows is exactly the twice-verified historical census (3). The one
--   other accepted count is 0, which is what the reviewed-migration
--   rehearsal sees when it replays history against an empty database;
--   any other count means the premise changed and the migration fails
--   loudly instead of retiring an unknown set of rows.
-- * The archive copy is built from the live table's own shape
--   (CREATE TABLE AS) and is count-verified before anything is
--   deleted.
-- * The append-only lifecycle trigger trg_webhook_event_lifecycle —
--   which raises on any DELETE — is dropped for the delete and
--   re-created verbatim (same name, timing, and guard function)
--   immediately after. The guard function itself is not touched.

DO $$
DECLARE
  stripe_rows integer;
BEGIN
  SELECT count(*) INTO stripe_rows
    FROM public.webhook_events_processed
   WHERE provider = 'stripe';
  IF stripe_rows NOT IN (0, 3) THEN
    RAISE EXCEPTION 'Expected exactly 3 historical stripe rows in webhook_events_processed (or 0 in a from-history rehearsal), found % — refusing to retire a different census', stripe_rows;
  END IF;
END $$;

-- Archive table: the live table's exact shape plus the archive stamp.
CREATE TABLE IF NOT EXISTS public.webhook_events_processed_stripe_archive AS
  SELECT *, now() AS archived_at
    FROM public.webhook_events_processed
   WHERE false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.webhook_events_processed_stripe_archive'::regclass
       AND contype = 'p'
  ) THEN
    ALTER TABLE public.webhook_events_processed_stripe_archive
      ADD PRIMARY KEY (id);
  END IF;
END $$;

ALTER TABLE public.webhook_events_processed_stripe_archive ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'webhook_events_processed_stripe_archive'
       AND policyname = 'service_role_full_access'
  ) THEN
    CREATE POLICY "service_role_full_access"
      ON public.webhook_events_processed_stripe_archive
      FOR ALL USING (auth.role() = 'service_role')
      WITH CHECK (auth.role() = 'service_role');
  END IF;
END $$;

REVOKE ALL ON public.webhook_events_processed_stripe_archive FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.webhook_events_processed_stripe_archive TO service_role;

-- Copy the historical rows verbatim before removing them.
INSERT INTO public.webhook_events_processed_stripe_archive
  SELECT *, now()
    FROM public.webhook_events_processed
   WHERE provider = 'stripe'
ON CONFLICT (id) DO NOTHING;

-- The delete runs only once the archive provably holds every live row.
DO $$
DECLARE
  live_rows integer;
  archived_rows integer;
BEGIN
  SELECT count(*) INTO live_rows
    FROM public.webhook_events_processed
   WHERE provider = 'stripe';
  SELECT count(*) INTO archived_rows
    FROM public.webhook_events_processed_stripe_archive
   WHERE provider = 'stripe';
  IF archived_rows < live_rows THEN
    RAISE EXCEPTION 'Archive holds % of % stripe rows — refusing to delete from webhook_events_processed', archived_rows, live_rows;
  END IF;
END $$;

-- The lifecycle guard blocks every DELETE by design; lift its trigger
-- for this one owner-ruled retirement and restore it verbatim.
DROP TRIGGER trg_webhook_event_lifecycle ON public.webhook_events_processed;

DELETE FROM public.webhook_events_processed
 WHERE provider = 'stripe';

CREATE TRIGGER trg_webhook_event_lifecycle
  BEFORE UPDATE OR DELETE ON public.webhook_events_processed
  FOR EACH ROW
  EXECUTE FUNCTION public.webhook_event_lifecycle_guard();

-- Narrow the provider check to the current provider set (no 'stripe'),
-- matching every other provider constraint in the system.
ALTER TABLE public.webhook_events_processed
  DROP CONSTRAINT webhook_events_processed_provider_check;
ALTER TABLE public.webhook_events_processed
  ADD CONSTRAINT webhook_events_processed_provider_check
  CHECK (provider IN ('sezzle','affirm','jotform','calendly','resend','sendgrid-inbound','paypal','domainee'));
