-- Apprentice agreements are platform-generated and signed electronically.
-- Employer offer letters are employer-side records, not learner upload requirements.
update public.apprentice_document_types
set is_required = false,
    description = 'Read and sign the generated apprenticeship agreement electronically in the apprentice portal. Do not upload a copy.'
where lower(document_type) = 'apprenticeship_agreement';

-- Replay guard (2027-01-02): this UPDATE filters on display_name, a
-- column apprentice_document_types has never had -- its creating
-- migration (20260527000003) defines the display-name column as
-- `name`, and production's employer_verification rows carry exactly
-- this statement's two literals in `name` with is_required already
-- false. The statement could never execute as written (42703), so it
-- now runs only if a display_name column is present; the table
-- comment below is unaffected.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'apprentice_document_types' AND column_name = 'display_name'
  ) THEN
    EXECUTE $upd$
    update public.apprentice_document_types
    set is_required = false,
        description = 'Completed by the assigned employer or Host Site in its employer dashboard. The apprentice does not upload this record.'
    where lower(document_type) = 'employer_verification'
      and display_name in (
        'Employer Verification / Offer Letter',
        'Host Salon Employment Verification'
      )
    $upd$;
  END IF;
END $$;

comment on table public.apprentice_document_types is
  'Upload-only apprentice evidence types. Student agreements and acknowledgments are generated and signed in the portal. Employer-side agreements remain in the employer workspace and are not apprentice upload requirements.';
