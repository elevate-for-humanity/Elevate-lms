-- Audit-log actor detach: undeletable-user collision fix (Dec 24, 2026)
--
-- Defect (found by the Supersonic production exercise, Dec 24, 2026;
-- owner ruling the same morning: "Any user who has ever generated an
-- audit log row cannot be deleted — a database rule collision — we need
-- to go ahead and fix that"):
--
--   audit_logs.actor_id carried FOREIGN KEY -> auth.users(id)
--   ON DELETE SET NULL, while TWO immutability triggers
--   (audit_logs_immutable / enforce_audit_log_immutability) raise on ANY
--   UPDATE or DELETE of an audit_logs row. Deleting a user made the FK
--   action try to UPDATE the user's audit rows (actor_id -> NULL); the
--   trigger raised P0001 and the whole deletion failed (Auth Admin API
--   500). Every staff/admin account accumulates audit rows by doing its
--   job, so every such account was permanently undeletable.
--
-- Fix shape — DETACH, do not rewrite: drop the foreign key. actor_id
-- becomes what an audit column actually is: a historical identifier
-- recorded as evidence at write time, not a live relationship the
-- database maintains. Consequences, all intended:
--   * Deleting a user performs ZERO writes to audit_logs. Immutability
--     is absolute — no trigger exemption is carved. (The alternative —
--     teaching both triggers to bless the FK null-out — would leave a
--     permanent, tamper-shaped hole in the control that matters most.)
--   * The audit rows survive deletion untouched, actor_id intact; once
--     the account is gone the identifier no longer resolves to a person
--     (joins find no user and render as a deleted actor). The log keeps
--     its evidentiary value: who acted is preserved as recorded.
--   * Sibling immutable tables were checked the same day:
--     compliance_audit_log and audit_failures carry NO FK to auth.users,
--     so this collision existed only here.
--
-- Proof case: the quarantined exercise test account
-- (sfc-mfa-exercise-20261224@elevateforhumanity.org, banned until 2126,
-- 13 audit rows) became deletable under this change and was deleted via
-- the Auth Admin API; its audit rows remain, unmodified.

alter table public.audit_logs drop constraint if exists audit_logs_actor_id_fkey;

comment on column public.audit_logs.actor_id is
  'Historical actor identifier (evidence as recorded at write time). Deliberately NOT a foreign key since Dec 24, 2026 (migration 20261224113000): the former ON DELETE SET NULL collided with the audit immutability triggers and made any audited user undeletable. Values survive account deletion detached — they no longer resolve to a live user.';
