-- Supersonic grant-layer repair (Dec 24, 2026)
--
-- Found by the first real production exercise of the #3476 upload/MFA path
-- (~/workspace/gate-train/supersonic-mfa-exercise-20261224.md). The RLS
-- policy DESIGN was proven correct; the grant layer under it was missing,
-- so the policies were unreachable for real signed-in users:
--
-- 1. `authenticated` held ZERO privileges on tax_document_uploads and
--    sfc_tax_documents (service_role only). Every PostgREST call by a real
--    user died 42501 at the grant layer before RLS ever evaluated. Grant
--    the privileges the shipped policy set already assumes; the policies
--    (owner/admin permissives + the RESTRICTIVE require_privileged_aal2
--    gate) remain the enforcement layer.
--
-- 2. tax_return_events: `authenticated` held INSERT but not SELECT, so any
--    return=representation insert (PostgREST's .insert().select() pattern)
--    died 42501 and rolled back. The owner SELECT policy already scopes
--    reads to the caller's own rows; grant the privilege it assumes.
--    Separately, the legacy-generation column return_id was NOT NULL while
--    the live route (lib/tax-software/server/return-access.ts
--    recordTaxReturnEvent) writes the current-generation columns
--    (tax_return_id / user_id / detail) — every real upload's
--    document_uploaded audit event died on the NOT NULL constraint and the
--    failure was only console.error'd. Drop the NOT NULL so both column
--    generations can be written (event_data/detail carry defaults;
--    actor_user_id is already nullable).
--
-- 3. The tax-documents storage bucket had NO AAL2 condition: a privileged
--    session at AAL1 could write the raw object layer directly while the
--    table layer required AAL2. Add ONE restrictive policy mirroring the
--    table design exactly — the same gate function
--    (security_private.privileged_session_mfa_satisfied(): service_role
--    passes, non-privileged users pass, privileged users pass only at
--    aal=aal2) — scoped to this bucket only.
--
-- Writer rule for tax_document_uploads (documented, deliberate): non-admin
-- reads are DENIED by design (auth_read_tax_document_uploads has
-- qual=false; the table carries uploader PII — name/email/phone — and has
-- no owner column to scope reads by; staff read through the admin bypass
-- policies). Writers must therefore insert with return=minimal (plain
-- .insert(), never .insert().select()); a representation read-back will
-- fail RLS and roll the insert back. That is the design, not a bug.

grant select, insert, update, delete on public.tax_document_uploads to authenticated;
grant select, insert, update, delete on public.sfc_tax_documents to authenticated;

grant select on public.tax_return_events to authenticated;
alter table public.tax_return_events alter column return_id drop not null;

drop policy if exists "require_privileged_aal2" on storage.objects;
create policy "require_privileged_aal2" on storage.objects
  as restrictive for all to authenticated
  using (bucket_id <> 'tax-documents' or security_private.privileged_session_mfa_satisfied())
  with check (bucket_id <> 'tax-documents' or security_private.privileged_session_mfa_satisfied());

comment on table public.tax_document_uploads is
  'Supersonic document intake (standalone surface). Writers: insert with return=minimal only — non-admin reads are denied by design (uploader PII, no owner column); staff read via admin bypass policies. AAL2 gate: require_privileged_aal2 (RESTRICTIVE). Grant layer repaired Dec 24, 2026 (migration 20261224110000).';
