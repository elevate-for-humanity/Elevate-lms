-- notification_outbox: reliable outbox for email/SMS notifications with retry logic
--
-- Root-fix (2027-01-02): this version was never applied to production
-- (no row in supabase_migrations.schema_migrations for 20260730000001).
-- On a fresh replay the table already exists, created by
-- 20260128000004_create_notification_outbox.sql with status as the
-- notification_status enum ('queued','processing','sent','failed' —
-- 'queued' plus 'processing' added by 20260313900001), so this file's
-- original TEXT-table definition no-ops and its partial index predicate
-- WHERE status = 'pending' failed with SQLSTATE 22P02 ('pending' has
-- never been a notification_status label; application code —
-- lib/notifications/processor.ts and the claim RPCs — polls 'queued').
-- The corrections below unify this file on the live vocabulary and make
-- every statement replay-safe against the table that actually exists:
--   * status default and index predicate use 'queued', not 'pending';
--   * next_retry_at / type are ensured with ADD COLUMN IF NOT EXISTS
--     (the live table carries type; next_retry_at is this file's own
--     retry column) before the indexes that reference them;
--   * indexes use IF NOT EXISTS and policies are DROP IF EXISTS +
--     CREATE, matching the idempotent pattern of 20260128000004.

CREATE TABLE IF NOT EXISTS notification_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL,
  recipient_email TEXT,
  recipient_phone TEXT,
  subject TEXT,
  payload JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued',
  retry_count INT NOT NULL DEFAULT 0,
  max_retries INT NOT NULL DEFAULT 5,
  next_retry_at TIMESTAMPTZ,
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE notification_outbox
  ADD COLUMN IF NOT EXISTS type VARCHAR(50),
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_notification_outbox_status_retry
  ON notification_outbox(status, next_retry_at)
  WHERE status = 'queued';

CREATE INDEX IF NOT EXISTS idx_notification_outbox_type
  ON notification_outbox(type);

ALTER TABLE notification_outbox ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_all" ON notification_outbox;
CREATE POLICY "service_role_all" ON notification_outbox
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "admin_read" ON notification_outbox;
CREATE POLICY "admin_read" ON notification_outbox
  FOR SELECT USING (auth.role() = 'authenticated');

COMMENT ON TABLE notification_outbox IS
  'Outbox table for reliable notification delivery. Background workers poll queued rows, attempt delivery, and update status.';
