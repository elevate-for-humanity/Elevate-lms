-- Org invite front half (producer) — schema alignment.
--
-- The acceptance half of the invite system shipped long ago (org_invites
-- table, get_org_invite_by_token RPC, /invite/[token] page), but nothing
-- ever created an invite. Building the producer surfaced three gaps:
--
-- 1. org_invites.role carries a legacy CHECK (valid_invite_role:
--    org_admin | staff | instructor | employer_partner | auditor) that
--    does not match the canonical organization vocabulary enforced on
--    organization_users.role (org_owner | org_admin | instructor |
--    reviewer | report_viewer, migration 20260328000003). An accepted
--    invite could therefore carry a role the membership table rejects.
--    Align org_invites to the canonical set. The table holds 0 rows, so
--    no data conversion is needed.
--
-- 2. The sender records the invitee's name, and exactly-once email
--    delivery needs a send stamp on the row: add invitee_name and
--    email_sent_at.
--
-- 3. Exactly-once creation: at most one pending (unaccepted) invite per
--    organization + email, enforced by a partial unique index. Expired
--    pending invites are renewed in place by the producer
--    (lib/org/invites.ts), so the index never blocks a legitimate re-send.

ALTER TABLE public.org_invites
  DROP CONSTRAINT IF EXISTS valid_invite_role;

ALTER TABLE public.org_invites
  ADD CONSTRAINT org_invites_role_check
  CHECK (role IN ('org_owner', 'org_admin', 'instructor', 'reviewer', 'report_viewer'));

ALTER TABLE public.org_invites
  ADD COLUMN IF NOT EXISTS invitee_name text,
  ADD COLUMN IF NOT EXISTS email_sent_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS org_invites_pending_org_email_unique
  ON public.org_invites (organization_id, lower(email))
  WHERE accepted_at IS NULL;
