-- Ameco's Enterprise LLC / Amiko Martin custom Program Holder MOU.
-- Compensation is $1,000 per attributable participant: $500 after verified
-- program start and $500 after documented program completion.
-- Preserve all unrelated Program Holder feature configuration.

-- Replay guard (2027-01-02): this UPDATE sets mou_type = 'custom', a
-- value program_holders_mou_type_check has never allowed -- the
-- constraint's list has been ('universal', 'custom_hvac_codelivery',
-- 'custom_cosmetology_codelivery') since 20260618000006, in every
-- replay model, so the UPDATE fails with 23514 everywhere and was
-- never applied (production's Ameco row still has mou_type
-- 'universal' and no custom_mou features). The UPDATE now runs only
-- when the live constraint definition allows the standalone value
-- 'custom'; the column comment below is unaffected. Whether the
-- Ameco custom MOU should be recorded under an allowed mou_type is
-- a business decision outside this repair.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.program_holders'::regclass
      AND conname = 'program_holders_mou_type_check'
      AND pg_get_constraintdef(oid) LIKE '%''custom''::text%'
  ) THEN
    EXECUTE $upd$
    update public.program_holders
    set
      mou_type = 'custom',
      features = coalesce(features, '{}'::jsonb) || jsonb_build_object(
        'custom_mou',
        jsonb_build_object(
          'version', '2026-10-ameco-technology-01',
          'compensation_per_participant', 1000,
          'initial_payment', 500,
          'initial_payment_trigger', 'verified_program_start',
          'completion_payment', 500,
          'completion_payment_trigger', 'documented_program_completion',
          'participant_attribution_required', true,
          'non_compete_required', true,
          'confidentiality_required', true,
          'requirements', jsonb_build_array(
            'Participant must be attributable to Ameco''s Enterprise / Amiko Martin in the system.',
            'First $500 becomes payable only after the participant has a verified start in the assigned program.',
            'Final $500 becomes payable only after documented program completion.',
            'Program Holder must complete the required non-compete and confidentiality acknowledgements.',
            'Duplicate, cancelled, withdrawn, or unverified participants do not independently trigger payment.'
          )
        )
      ),
      updated_at = now()
    where lower(coalesce(organization_name, name, '')) in (
      'ameco''s enterprise',
      'ameco''s enterprise llc'
    )
       or lower(coalesce(contact_name, '')) in ('amiko martin', 'ameco martin')
    $upd$;
  END IF;
END $$;

comment on column public.program_holders.features is
'Program Holder role-scoped configuration. custom_mou may contain participant compensation triggers and required agreement acknowledgements.';
