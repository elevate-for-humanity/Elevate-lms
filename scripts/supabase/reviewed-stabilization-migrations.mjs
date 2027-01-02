import {checkTrainingReplacements, trainingColumns} from './training-replacements.mjs';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { holderMouProjectionMigration, holderMouProjectionQuery, holderMouReceiptMigration, holderMouReceiptSchemaQuery, verifyServingHolderWriters } from './holder-mou-receipt-schema.mjs';
import { hostShopOrientationMigration, hostShopOrientationSchemaQuery, requireHostShopOrientationSchema } from './host-shop-orientation-schema.mjs';
import { capstoneRecoveryMigration, capstoneRecoverySchemaQuery } from './icbp-capstone-recovery-schema.mjs';
import { icbpEmptyMediaMigration, icbpEmptyMediaSchemaQuery } from './icbp-empty-media-schema.mjs';
import { studioReviewMigrations, studioReviewPolicy, studioReviewSchemaQuery, requireStudioReviewSchema } from './studio-team-review-schema.mjs';
import { parisMigrations, parisReviewedMigrations, parisCheckpointMigration, parisMergeFenceMigration, parisOwnEngineMigration, parisMergeFenceSchemaQuery, parisSchemaQuery, parisCheckpointSchemaQuery, parisOwnEngineSchemaQuery, requireParisSchema, parisPolicyQuery, requireParisPolicyBaseline } from './paris-schema-gate.mjs';

import { invictaExecutionMigrations, invictaExecutionPrerequisitesQuery, invictaExecutionReadbackQueries, invictaExecutionReadbackKeys, invictaInspectionPredecessorQuery, invictaCandidateReceiptUpgrade, invictaCandidateReceiptPredecessorQuery } from './invicta-execution-schema.mjs';

const repository = 'elevate-for-humanity/Elevate-lms';
export const productionProject = 'cuxzzpsyufcewtmicszk';
// This is the pinned set of reviewed releases (PR 2912 stabilization plus the
// 2026-12-02 Phase 3.2/dashboard pair and the 2026-12-03 SMS and learner
// paperwork migrations) plus the versioned PARIS recovery schema. Future SQL
// requires an individually reviewed entry.
const storeReviewedMigrations = Object.freeze([
  { version: '20261206054804', name: 'settle_paid_implementation_order', sha256: '20c383ab00aa54a70c9f92fddb853ea53282ccf1ede38d7c522b45c41d6446c6' },
  { version: '20261206054805', name: 'complete_paid_store_order', sha256: 'de82bc51ca7d9f7542f6a9e9575a467c4ad2885ddc0784a10ba692a8d0c451d5' },
  { version: '20261206054849', name: 'save_admin_store_product_tiers', sha256: 'db10d45035c5e1143027167336614f8a2b184e996eb218b796507fd4793b5c05' },
  { version: '20261206055151', name: 'schedule_paid_store_subscription', sha256: '36a50665856297fab9fa7faa7de7d5c4bf0b26ffbf3544a621d0f112604417bb' },
  { version: '20261206212100', name: 'preserve_paid_store_renewal_coverage', sha256: '3f3ed26ab1917b1f0eb4623bdcbea16d9e26fb76bbb4b6201c7d494fc52d5e40' },
]);
// Registered by PR #3297 for the guest-checkout/PayPal store work. These two
// carry the highest versions in the reviewed set, so the flat
// reviewedMigrations list appends them last: the CLI ordering contract
// (reviewed-cli-ordering.integration) requires that list to match applied
// history in version order. They still apply in the store phase, because
// storeVersions below unions both store arrays.
const storeGuestRefundMigrations = Object.freeze([
  { version: '20261212180000', name: 'store_guest_paypal_refunds', sha256: '43779ba7901c27e213fff3a1a044ded7529f6487e59d3adef592883b130eaadb' },
  { version: '20261212190000', name: 'store_orders_provider_session_id', sha256: '135e30063213fe5a06b2555c634a33c45e444f35af35a89b071d466c01b30521' },
]);
const tradeTuitionMigration = Object.freeze({
  version: '20261213125957', name: 'align_trade_tuition_and_course_paths', sha256: '26c82b77be12dbafebe82b22079661a0ad063d1fabfc667960d0ae9572025004',
});
const externalTrainingMigration = Object.freeze({
  version: '20261213115438', name: 'restrict_external_training', sha256: 'da5e6e4e8a8a7bf515f594f55587927b579a8f026124295d76630d8eeac245e5',
});
// The restrict_external_training predicate is read back through the
// Management API during release verification; read-only API queries run
// as supabase_read_only_user, which the original grant list omitted, so
// every verification failed with permission denied. This migration
// grants that role execute on the predicate.
const restrictedSourceAdminGrantMigration = Object.freeze({
  version: '20261215030000', name: 'grant_restricted_training_source_api_read', sha256: 'd83dcafb5390894a66321637601af2fa0ff00d5f85e6a6ce19c3fb415b247ac7',
});
const programOutboxMigration = Object.freeze({
  version: '20261213113053', name: 'atomic_paid_program_outbox', sha256: '18cc996c29966a4fcc83177a86d8b5d9af40afc1c3e61e63f467e26b45358e82',
});
// Registered Dec 13, 2026 for the store checkout-paths work (EPA 608 bundle
// activation, the checkout-attempts ledger, per-product usage events). They
// carry higher versions than the guest-refund pair, so the flat
// reviewedMigrations list appends them after it; storeVersions below unions
// all three store arrays so they apply in the store phase.
const storeCheckout20261213Migrations = Object.freeze([
  { version: '20261213090000', name: 'activate_epa608_store_bundle', sha256: '422e5e96f441dc4a8937bbfac09852f4ed79533436f2a66c088428b36bbb1cc3' },
  { version: '20261213093000', name: 'store_checkout_attempts', sha256: 'c45de8c1cf9b358212ee032d141ba64ae12d2ded108f2d3d43867caa40477819' },
  { version: '20261213094500', name: 'store_product_usage_events', sha256: 'eae09491742b34056c048aa297981cb3fe3f76e92cc27064a2d268c607b3d222' },
]);
// Registered Dec 13, 2026 for the stabilization work: microcourse paid
// activation moves off the retired provider gate onto QuickBooks fulfillment.
// Applies in the after-merge-fence phase.
const microcourseQuickBooksActivationMigration = Object.freeze({
  version: '20261213120000', name: 'microcourse_paid_activation_quickbooks',
  sha256: 'f02cf8e9759ea142ebf4ede511bf36f6c5a83c44463cbe8dcb55cecafa780326',
});
const documentPolicyMigration = Object.freeze({
  version: '20261207100023',
  name: 'paris_chat_document_namespace_server_only',
  sha256: '24796ccab41ccc273ef9be0a784c239eba79c5ffae65ef031388c503c93ecd7b',
});
const councilReservationMigration = { version: '20261207112200', name: 'reserve_studio_inference_commitments', sha256: 'c52737af16defc2656c959a2b1ce6a18da83df65418af37d4006ab89e208badb' };
const enrollmentRequirementsMigration = { version: '20261208191500', name: 'materialize_enrollment_requirements_on_create', sha256: '8e62cf3498b8fdd39a4d74ac63d8324a3d117f88f18b7c47b29ed44a67a0697f' };
const enrollmentRequirementsSyncMigration = { version: '20261208191600', name: 'sync_enrollment_requirements_from_documents', sha256: 'a9dabea5692c67e8bd87c3b0bb418f4ab777ff04b333b6c2509ac1dadd6e91d0' };
const interofficeAlertsMigration = { version: '20261209020000', name: 'interoffice_alerts_all_owner_mailboxes', sha256: 'fd03f51aef108c0c2ad614c6c119da6dd1faf139b4c7779e39c0b6c4cef7ddc5' };
const enrollmentRequirementsConvergenceMigration = { version: '20261209021000', name: 'enrollment_requirements_convergence', sha256: 'e501e133b69f4bb035e7b52796d70a8673e31f364732493752cc14b64cd0f09f' };
const orientationReconcileMigration = { version: '20261208140000', name: 'onboarding_live_progress_reconcile', sha256: '83a1022fcaf9e6b707ccded1f7e42034aff8dc3eb460345da744b00b0bd7089d' };
const applicationSnagsMigration = { version: '20261210070000', name: 'application_snags', sha256: '22e24e3c7f73bbac172f2d0e5cbfd98b400743b6402a03e5add7a135161fe66a' };
export const orientationPrerequisitesQuery = `select current_setting('server_version_num')::int >= 150000
  and to_regclass('public.orientation_completions_user_id_unique') is null
  and to_regtype('public.onboarding_status') is not null
  and not exists (
    select 1
    from (values
      ('orientation_completions', array['id', 'user_id', 'orientation_type', 'program_id',
        'video_url', 'name', 'created_at', 'completed_at', 'visited_at']),
      ('onboarding_progress', array['id', 'user_id', 'step', 'status', 'current_step',
        'is_complete', 'completed', 'completed_at', 'updated_at', 'profile_completed',
        'profile_completed_at', 'agreements_completed', 'agreements_completed_at',
        'handbook_acknowledged', 'handbook_acknowledged_at', 'documents_uploaded',
        'documents_uploaded_at', 'orientation_completed', 'orientation_completed_at']),
      ('license_agreement_acceptances', array['user_id', 'agreement_type', 'accepted_at']),
      ('handbook_acknowledgments', array['user_id', 'acknowledged_at']),
      ('profiles', array['id', 'handbook_acknowledged_at'])
    ) as prerequisite(table_name, columns)
    cross join lateral unnest(prerequisite.columns) as required(column_name)
    where not exists (
      select 1 from information_schema.columns actual
      where actual.table_schema = 'public' and actual.table_name = prerequisite.table_name
        and actual.column_name = required.column_name
    )
  ) as orientation_prerequisites_ready`;
export const orientationScopeQuery = `select exists (
  select 1 from pg_index i
  where i.indexrelid = to_regclass('public.orientation_completions_scope_unique')
    and i.indrelid = to_regclass('public.orientation_completions')
    and i.indisunique and i.indisvalid and i.indnullsnotdistinct
    and i.indpred is null and i.indnatts = 5
    and array(
      select a.attname::text
      from unnest(i.indkey) with ordinality as k(attnum, position)
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
      order by k.position
    ) = array['user_id', 'orientation_type', 'program_id', 'video_url', 'duplicate_discriminator']
) as orientation_scope_ready`;
// HVAC improvements (2026-12-08): seed the EPA 608 Certification Prep
// learning path. Runs as its own final phase (see phases below) so its
// higher version never makes the earlier phases look out of order.
// Reconciled 2026-12-09: this phase runs after the enrollment-requirements
// phase; the barber workbook phase [20261209003000] appends after it at
// that branch's own reconciliation.
const hvacLearningPathSeedMigration = { version: '20261209010000', name: 'seed_epa_608_certification_prep_path', sha256: '6da5333f1e05bc6168fcf1c36a018d3af187fbffcb0509b68cb702ca29b241b5' };
const workbookSelfCheckMigration = { version: '20261210040500', name: 'allow_bookkeeping_workbook_self_check', sha256: '4e2382b0854d2d026fc8c09dadff35df9b398a2d842ba0c48ff72fcd46d6aea4' };
const workbookSelfCheckValidation = { version: '20261210040600', name: 'validate_bookkeeping_workbook_self_check', sha256: 'af1277dc8468b830492a61c533d325cb785688e6761c991636fb4f8982a93d00' };
const barberWorkbookSectionMigration = { version: '20261209003000', name: 'barber_workbook_client_records_section', sha256: '098f929cd85888d68fd1750b6ba47aba419837af3da5d31cb5dea8b599107787' };
const videoClaimInspectionMigration = { version: '20261209030000', name: 'claim_video_jobs_inspection_candidates', sha256: '711d213450b3f51dad715cfcde4caab6974a171ee0ad7e0be014643815c804a3' };
const hvacWrittenMigration = { version: '20261210160500', name: 'protect_hvac_workbook_attempts', sha256: '1f437f0ed0b0654134e6fc0232aae8a6da05cf06af15c80d0433404626c6f3d9' };
const hvacInstructorReadMigration = { version: '20261210151333', name: 'align_hvac_instructor_workbook_license', sha256: '61e66cc3dc97929405991391c26402eb268e4a19638872297650373d85e248ad' };
const adminStudentProgressMigration = { version: '20261210172000', name: 'create_admin_student_progress_reports', sha256: '41bc947e43cc9d573f46c3737ffc477d13e86d7c19be9dabbe5c22888146de3a' };
const recoveryDispositionMigration = {
  version: '20261208130000',
  name: 'autonomous_recovery_atomic_disposition',
  sha256: '226728c42a1690fd8c7ffe3f732bbf4d18ed9cfe9cd0074ff70997f0f74aa974',
};
// Validate the live event ledger itself. Neither a history row nor an RPC
// with the correct name proves that retries are isolated from worker claims.
// Current ai_tasks has attempts, so the RPC refuses legacy ai_tasks.error writes.
export const recoveryColumnTypes = `values
      ('agentic_build_tasks', 'id:uuid status:text error:text lease_owner:text lease_expires_at:timestamptz heartbeat_at:timestamptz next_attempt_at:timestamptz attempt_count:int4 max_attempts:int4'),
      ('ai_tasks', 'id:uuid status:text updated_at:timestamptz attempts:int4 user_id:uuid studio_run_id:uuid studio_run_step_id:uuid tool_name:text result_json:jsonb tool_output:jsonb error_message:text started_at:timestamptz execution_token:uuid dispatch_recovery:jsonb completed_at:timestamptz'),
      ('autonomous_recovery_events', 'id:uuid queue_name:text record_id:uuid action:text reason:text attempts_before:int4 max_attempts:int4 signature:text sweeper_id:text'),
      ('courses', 'id:uuid status:course_status'),
      ('devstudio_jobs', 'id:uuid user_id:uuid tool_name:text tool_args:jsonb status:text result:jsonb created_at:timestamptz'),
      ('paris_autopilot_policy', 'id:bool actor_id:uuid enabled:bool last_tick_at:timestamptz'),
      ('paris_code_repairs', 'id:uuid actor_id:uuid fingerprint:text goal:text status:text candidate:jsonb source_job_id:uuid workflow_run_id:int8 release_sha:text verification:jsonb error_code:text dispatched_at:timestamptz created_at:timestamptz updated_at:timestamptz attempt_count:int4 attempt_history:jsonb ledger_revision:int8'),
      ('platform_incidents', 'id:uuid tenant_id:uuid incident_type:varchar status:varchar affected_services:jsonb description:text created_by:uuid remediation:text created_at:timestamptz'),
      ('profiles', 'id:uuid role:text'),
      ('ultimate_autopilot_pools', 'build_id:uuid state:text id:uuid'),
      ('ultimate_build_jobs', 'id:uuid build_id:uuid status:text last_error:text lease_owner:text lease_expires_at:timestamptz heartbeat_at:timestamptz available_at:timestamptz updated_at:timestamptz external_execution_id:uuid attempts:int4 max_attempts:int4 payload:jsonb priority:int4 created_at:timestamptz execution_generation:int8 monitor:jsonb job_type:text'),
      ('ultimate_course_builds', 'id:uuid status:text recovery_attempts:int4 current_step:text findings:jsonb updated_at:timestamptz profile:jsonb course_id:uuid'),
      ('ultimate_job_attempt_history', 'job_id:uuid execution_generation:int8 worker_id:text event_type:text'),
      ('ultimate_lesson_builds', 'id:uuid build_id:uuid lesson_key:text competency_id:text updated_at:timestamptz'),
      ('ultimate_lesson_steps', 'lesson_build_id:uuid step:text state:text findings:jsonb completed_at:timestamptz')
    `;
export const missingRecoveryColumns = `select required.tbl, expected.field from (${recoveryColumnTypes}) as required(tbl,cols)
    cross join lateral unnest(string_to_array(required.cols,' ')) as expected(field)
    where not exists (
      select 1 from information_schema.columns c
      where c.table_schema='public' and c.table_name=required.tbl
        and c.column_name=split_part(expected.field,':',1)
        and c.udt_name=split_part(expected.field,':',2)
        and c.udt_schema=case when expected.field='status:course_status' then 'public' else 'pg_catalog' end
    )`;
export const recoveryPrerequisitesQuery = `select exists (
  select 1 from pg_class c
  where c.oid=to_regclass('public.autonomous_recovery_events') and c.relrowsecurity
    and not has_table_privilege('anon',c.oid,'INSERT')
    and not has_table_privilege('authenticated',c.oid,'INSERT')
    and has_table_privilege('service_role',c.oid,'INSERT')
    and exists (
      select 1 from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=i.indkey[0]
      where i.indrelid=c.oid and i.indisunique and i.indisvalid and i.indimmediate
        and i.indnkeyatts=1 and i.indpred is null and a.attname='signature')
  ) and not exists (
    ${missingRecoveryColumns}
  ) and not exists (
    -- Bounded parallelism (migration 20261225010000): the single global
    -- active-repair slot is retired; its absence is part of the
    -- reviewed state, and the per-source index below replaces it.
    select 1 from pg_index i
    where i.indexrelid=to_regclass('public.paris_code_repairs_one_active')
  ) and exists (
    select 1 from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=i.indkey[0]
    where i.indexrelid=to_regclass('public.paris_code_repairs_one_active_per_source')
      and i.indrelid=to_regclass('public.paris_code_repairs')
      and i.indisunique and i.indisvalid and i.indimmediate and i.indnkeyatts=1
      and i.indpred is not null and a.attname='source_job_id'
      and position('status = ANY (ARRAY[''dispatched''::text, ''patching''::text, ''validating''::text, ''deploying''::text, ''verifying''::text])' in pg_get_expr(i.indpred,i.indrelid))>0
      and position('source_job_id IS NOT NULL' in pg_get_expr(i.indpred,i.indrelid))>0
  ) and to_regprocedure('auth.role()') is not null
    and to_regprocedure('public.ultimate_autopilot_job_ready(uuid)') is not null
    and exists (select 1 from pg_enum where enumtypid=to_regtype('public.course_status')
      and enumlabel='archived') as recovery_prerequisites_ready`;
export const recoveryDispositionQuery = `select exists (
  select 1 from pg_proc p
  where p.oid=to_regprocedure('public.apply_autonomous_recovery_disposition_v1(text,uuid,text,timestamptz,text,jsonb,jsonb)')
    and not p.prosecdef and p.proconfig @> array['search_path=""']
    and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='7871a9ca3dae20e588fb8a75b5384492ca02d935e2e34ff2c7022d7197fedbcf'
    and not has_function_privilege('anon',p.oid,'EXECUTE')
    and not has_function_privilege('authenticated',p.oid,'EXECUTE')
    and has_function_privilege('service_role',p.oid,'EXECUTE')
  ) as recovery_disposition_ready`;
const executionMigration = {
  version: '20261213112000', name: 'paris_execution_lease',
  sha256: '0b3b66e5c489e94f5300225dcfec0250633bb69dea42a24f71efe41917c0168e',
};
const terminalClaimMigration = {
  version: '20261211123426', name: 'fence_terminal_ultimate_build_claims',
  sha256: '6244a7d4097b002e731709795607d44aec23faca6801a2ef49a4b6caf486f369',
};
const holderProgramCourseReadMigration = {
  version: '20261212070000', name: 'holder_program_course_read',
  sha256: '2e3f721e7efcfe5a871a9aadf1fb960649edd1849f031bd342d4ddda3db71f03',
};
export const holderProgramCourseReadQuery = `select exists (
  select 1 from pg_proc p
  where p.oid=to_regprocedure('rpc_private.holder_program_course_read(uuid)')
    and p.prosecdef and p.proconfig @> array['search_path=""']
    and has_function_privilege('authenticated',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute')
) and exists (
  select 1 from pg_proc p
  where p.oid=to_regprocedure('rpc_private.holder_program_lesson_read(uuid)')
    and p.prosecdef and p.proconfig @> array['search_path=""']
    and has_function_privilege('authenticated',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute')
) and exists (
  select 1 from pg_proc p
  where p.oid=to_regprocedure('rpc_private.holder_program_workbook_read(uuid)')
    and p.prosecdef and p.proconfig @> array['search_path=""']
    and has_function_privilege('authenticated',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute')
    and p.prosrc like '%holder_program_course_read%'
) and exists (
  select 1 from pg_proc p
  where p.oid=to_regprocedure('rpc_private.workbook_program_access(uuid)')
    and p.prosrc like '%holder_program_workbook_read%'
) and (
  select count(*)=2 from pg_policy pol
  where pol.polrelid='public.course_lessons'::regclass and not pol.polpermissive
    and pol.polname in ('holder_lesson_enrollment_required','paced_lesson_select')
    and pg_get_expr(pol.polqual,pol.polrelid) like '%holder_program_lesson_read%'
) as holder_program_course_read_ready`;
const cnaCdlWiringMigration = {
  version: '20261212080000', name: 'wire_cna_cdl_canonical_courses',
  sha256: '1fb6294306b63a686ce948560ae9bcc4600583f7daaf426e789116016af5d63b',
};
export const cnaCdlWiringQuery = `select (
  select count(*)=2 from public.courses c
  where c.slug in ('cna-training-evening','cdl-training')
    and c.status='published' and c.is_active
    and (select count(*) from public.course_lessons l where l.course_id=c.id and l.is_published) >= 10
    and exists (select 1 from public.program_courses pc where pc.program_id=c.program_id and pc.course_id=c.id)
    and exists (select 1 from public.training_courses tc where tc.id=c.id and tc.canonical_course_id=c.id)
) as cna_cdl_wiring_ready`;
const claimOriginal = 'cf6df926394718e48e921b80a26765bd1e453af04eff32aa78e3583953698a8f';
const claimGuarded = '624a3de607c2e9e60648af71fc07303be859de5d7de5b39372caccd8a302b8de';
export const terminalClaimQuery = allowOriginal => `select exists (
  select 1 from pg_proc p
  where p.oid=to_regprocedure('public.claim_ultimate_course_role_job(text,integer,text)')
    and p.prosecdef and p.proconfig @> array['search_path=""']
    and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') in ('${claimGuarded}'${allowOriginal ? ", '"+claimOriginal+"'" : ''})
    and not has_function_privilege('anon',p.oid,'EXECUTE')
    and not has_function_privilege('authenticated',p.oid,'EXECUTE')
    and has_function_privilege('service_role',p.oid,'EXECUTE')
  ) as terminal_claim_ready`;
const qaSubmissionGuardMigration = {
  version: '20261212234131', name: 'skip_qa_application_submission',
  sha256: 'c0122fdf3c0448e8b2bf9b113536f73ef871492e508a2c57a9671ce9b43fdf5d',
};
export const qaSubmissionGuardQuery = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'qa-submission-guard-readback.sql'),
  'utf8',
).trim();
const marketingShellMigration = {
  version: '20261216010000', name: 'marketing_shell_intake_and_content',
  sha256: 'd719fae1dbc11f1abfe1bf8a60464c440051080c6c1aa8d388bfaf045164a39c',
};
export const marketingShellQuery = `select (
  select count(*)=5 from (values
    ('compliance_reports'),('advising_requests'),('licensing_requests'),
    ('event_registrations'),('discussion_likes')
  ) as required(table_name)
  join pg_class c on c.oid=to_regclass('public.'||required.table_name)
  where c.relrowsecurity
    and not has_table_privilege('anon',c.oid,'INSERT')
    and not has_table_privilege('authenticated',c.oid,'INSERT')
    and has_table_privilege('service_role',c.oid,'INSERT')
) and exists (
  select 1 from pg_proc p
  where p.oid=to_regprocedure('public.increment_discussion_like(uuid,uuid)')
    and p.prosecdef
    and has_function_privilege('service_role',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute')
    and not has_function_privilege('authenticated',p.oid,'execute')
) and exists (
  select 1 from information_schema.columns
  where table_schema='public' and table_name='ojt_hours_log' and column_name='review_status'
) and exists (
  select 1 from information_schema.columns
  where table_schema='public' and table_name='program_discussion_replies' and column_name='thread_id'
) as marketing_shell_ready`;
const shellLmsRealDataMigration = {
  version: '20261216010100', name: 'shell_lms_real_data',
  sha256: 'e055f94c5c2b892350d701113aad0cf8ce1f9a5ff4949706cb35d16543a7cd3d',
};
export const shellLmsRealDataQuery = `select (
  select count(*)=5 from pg_class c
  join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relrowsecurity
    and c.relname in ('portfolio_projects','portfolio_shares','support_ticket_replies','practice_missed_questions','user_preferences')
) and (
  select count(*)=13 from pg_class c
  join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relrowsecurity
    and c.relname in ('student_competency_progress','competencies','peer_review_assignments','peer_reviews','study_sessions','resource_bookmarks','support_tickets','content_library','portfolio_projects','portfolio_shares','support_ticket_replies','practice_missed_questions','user_preferences')
) and (
  select count(*)=21 from pg_policy pol
  where pol.polname in (
    'shell_competency_progress_select_own','shell_competencies_select_authenticated',
    'shell_peer_assignments_select_own','shell_peer_reviews_select_party',
    'shell_peer_reviews_insert_reviewer','shell_peer_reviews_update_reviewer',
    'shell_study_sessions_select_host','shell_study_sessions_insert_host',
    'shell_study_sessions_update_host','shell_study_sessions_delete_host',
    'shell_resource_bookmarks_own','shell_support_tickets_select_own',
    'shell_support_tickets_insert_own','shell_content_library_select_public',
    'shell_external_completion_update_own','shell_portfolio_projects_own',
    'shell_portfolio_shares_own','shell_support_replies_select_ticket_owner',
    'shell_support_replies_insert_ticket_owner','shell_practice_missed_own',
    'shell_user_preferences_own'
  )
) and exists (
  select 1 from pg_indexes
  where schemaname='public' and indexname='resource_bookmarks_user_resource_uidx'
) as shell_lms_real_data_ready`;
const phoneMailStudioShellMigration = {
  version: '20261216010300', name: 'phone_mail_studio_shell_engines',
  sha256: '85deeee64e0e0d5de026b58097e34474c1228766c46090584cc92e28b5eaac14',
};
export const phoneMailStudioShellQuery = `select (
  select count(*)=3 from information_schema.columns
  where table_schema='public' and table_name='push_subscriptions'
    and column_name in ('app','origin','scope')
) and (
  select count(*)=4 from information_schema.columns
  where table_schema='public' and table_name='phone_systems'
    and column_name in ('applied_revision','applied_at','apply_status','apply_error')
) and exists (
  select 1 from pg_class c
  where c.oid=to_regclass('public.phone_config_apply_jobs') and c.relrowsecurity
    and not has_table_privilege('anon',c.oid,'INSERT')
    and not has_table_privilege('authenticated',c.oid,'INSERT')
    and has_table_privilege('service_role',c.oid,'INSERT')
) and (
  select count(*)=4 from information_schema.columns
  where table_schema='public' and table_name='ai_deployments'
    and column_name in ('workflow_run_id','target_sha','verified_at','verification')
) as phone_mail_studio_shell_ready`;
const aiLanesDrainMigration = {
  version: '20261216010400', name: 'ai_lanes_drain_indexes',
  sha256: '71a8068a5e554cfe39d872d801eb5a5e6f05993ae77f798bfd54fd54e57f0fb1',
};
export const aiLanesDrainQuery = `select (
  select count(*)=2 from pg_index i
  where i.indexrelid in (to_regclass('public.ai_tasks_lane_drain_idx'), to_regclass('public.job_queue_consumer_idx'))
    and i.indisvalid
) as ai_lanes_drain_ready`;

// Shell/subscriptions/tax fold (Elizabeth, 2026-12-16): seven Dec-12 lanes
// folded onto current main in one combined PR. Migration versions renumbered
// after main's 20261215030000; admin entry + readback created here (the lane
// never had one). Tax bucket companion 20261216010700 stays manual (Supabase
// SQL editor), deliberately not in this reviewed runner.
const adminStoreShellMigration = {
  version: '20261216010200', name: 'admin_store_shell_fixes',
  sha256: '9ae394c14f4c6278b938d3b7f2d93d82809a1987b6a8db224dad78f665802f07',
};
export const adminStoreShellQuery = `select (
  select count(*)=2 from information_schema.columns
  where table_schema='public' and table_name='website_pages'
    and column_name in ('meta_title','meta_desc')
) and (
  select count(*)=3 from information_schema.columns
  where table_schema='public' and table_name='workforce_board_cases'
    and column_name in ('participant_name','subject','priority')
) and exists (
  select 1 from pg_class c
  where c.oid=to_regclass('public.employer_partnerships') and c.relrowsecurity
) and exists (
  select 1 from information_schema.columns
  where table_schema='public' and table_name='marketplace_products'
    and column_name='price_cents'
) as admin_store_shell_ready`;
const subscriptionsCleaningMigration = {
  version: '20261216010500', name: 'subscriptions_cleaning_recurring_dunning',
  sha256: 'da98031c84a8739a4d45608877f938e470f0c7cfb817fc77947a9f10c8c6d7e6',
};
export const subscriptionsCleaningQuery = `select (
  to_regclass('public.billing_dunning_events') is not null
  and exists (select 1 from information_schema.columns where table_schema='public'
    and table_name='cleaning_memberships' and column_name='paused_at')
  and exists (select 1 from information_schema.columns where table_schema='public'
    and table_name='billing_schedules' and column_name='dunning_status')
  and to_regprocedure('public.cleaning_pause_membership(uuid,uuid)') is not null
  and to_regprocedure('public.cleaning_resume_membership(uuid,uuid)') is not null
  and not has_table_privilege('anon','public.billing_dunning_events','SELECT')
  and not has_table_privilege('authenticated','public.billing_dunning_events','SELECT')
  and has_table_privilege('service_role','public.billing_dunning_events','INSERT')
) as subscriptions_cleaning_ready`;
const taxWorkspaceMigration = {
  version: '20261216010600', name: 'tax_workspace_documents_tracker',
  sha256: '4ea0230fef87b221dc8413edb84307fad1669308aef2c6349174e6973e10b0e3',
};
export const taxWorkspaceQuery = `select (
  select count(*)=2 from pg_class c
  join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relrowsecurity
    and c.relname in ('tax_return_documents','tax_return_events')
) and not has_table_privilege('anon','public.tax_return_documents','SELECT')
  and not has_table_privilege('anon','public.tax_return_events','SELECT')
as tax_workspace_ready`;
export const foldMigrations = Object.freeze([
  marketingShellMigration, shellLmsRealDataMigration, adminStoreShellMigration,
  phoneMailStudioShellMigration, aiLanesDrainMigration,
  subscriptionsCleaningMigration, taxWorkspaceMigration,
]);
// Dec 20, 2026 batch (PR #3420 full-payment checkout + PARIS repair phases),
// registered Dec 24, 2026 — see the note at the tail of reviewedMigrations.
const dec20CheckoutRepairMigrations = Object.freeze([
  Object.freeze({version:'20261220130000',name:'paypal_full_payment_sessions',sha256:'a3ff94f3f887f6c125fd9d749066c3c2b134a634c56a626f5187505647991b8c'}),
  Object.freeze({version:'20261220130400',name:'checkout_attempt_provider_session',sha256:'bba63c7697d2b370283b0546c070f7c7bb58636a834165fb69fd30d777fe46df'}),
  Object.freeze({version:'20261220150000',name:'paris_repair_phase_jobs',sha256:'fe1a91c0eeb2359398d30475285a142a7f671aecc7ac07869bd64ed9d758f37d'}),
]);
// Dec 24, 2026: Supersonic grant-layer repair (grants under the #3476 AAL2
// policy set + tax_return_events audit-insert repair + tax-documents bucket
// AAL2 restrictive policy) and the audit-log actor detach (undeletable-user
// collision fix). Both applied to production Dec 24, 2026 with their
// schema_migrations ledger rows inserted in the same pass.
const dec24SupersonicRepairMigrations = Object.freeze([
  Object.freeze({version:'20261224110000',name:'supersonic_grant_layer_repair',sha256:'1308de0fd43cbcdffc696998ffddf0d967de4bc2dfefcb5e70ae2d45b1caf8a6'}),
  Object.freeze({version:'20261224113000',name:'audit_logs_actor_detach',sha256:'652e4bc2f73a4d75ed120f6561e175ccadda38b0706179bd38a1ae59fceea3e9'}),
]);
// Dec 24, 2026 gate train: the PARIS cure migrations (pilot-defense
// removal, terminal 'failed' status, machinery gaps), the Milady queue
// drop, and the Milady column retirement (values archived verbatim
// before the drop). All applied to production Dec 24, 2026 with their
// schema_migrations ledger rows inserted in the same pass. Split in
// two groups so the flat reviewed list stays in version order around
// the Supersonic repair pair.
const dec24GateTrainEarlyMigrations = Object.freeze([
  Object.freeze({version:'20261223080000',name:'paris_pilot_defense_removed',sha256:'f38cd46cae0b31e478354b900cbf619f1d67253b4f716490aa6f6c294df0b6e8'}),
  Object.freeze({version:'20261223120000',name:'paris_terminal_failed_status',sha256:'12593bf007e5951f3084bf3db0d6bfe0157b024351c5a859ed078d59db262357'}),
]);
const dec24GateTrainLateMigrations = Object.freeze([
  Object.freeze({version:'20261224140000',name:'drop_milady_provisioning_queue',sha256:'3e41a78574c0d9939b2fa1e59dc9ef11e4f107e7d4301d5e1aba08dc1a5e3d42'}),
  Object.freeze({version:'20261224150000',name:'paris_machinery_gaps',sha256:'86bd638971824dbcd5cd5b17c31846fe47435ef93d190f33f780a313cec580b6'}),
  Object.freeze({version:'20261224160000',name:'milady_columns_retirement',sha256:'827a1fd8bc2140a00cba9c7badaef9c080f4c9595f44515860f0dbdd20eba297'}),
  Object.freeze({version:'20261224170000',name:'ci_schema_contract_repairs',sha256:'fced822953109df1502fa7e033298cbb1ba47b673389d0d93c5ea400773015f3'}),
]);
// Dec 25, 2026: PARIS lease heartbeat. The SQL landed in a08b16df9 as a
// file but was never enrolled here, so release schema jobs reported
// success while applying nothing for it (production had no
// schema_migrations row for 20261225210000 and the live
// guard_paris_execution() kept the pre-heartbeat body). It carries the
// highest version in the reviewed set, so the flat list appends it last
// (the ordering contract requires version order). This migration
// re-creates guard_paris_execution(), so the execution-guard body pin in
// verifyExecutionGuard below is updated in the same landing to the new
// body's digest — the same repair d5d863d9e made when 20261223120000
// replaced the guard.
const parisLeaseHeartbeatMigrations = Object.freeze([
  Object.freeze({version:'20261225210000',name:'paris_lease_heartbeat',sha256:'a1036db8804936aab5d0e2d971c0067aa1737222d1e5ef1938a4baa4635b0873'}),
]);

// Registered Dec 25, 2026 for the Invicta plugin trials (Elizabeth's
// plugin model: the catalog is visible to every customer, use is gated
// per plugin by minimum Invicta plan tier, the trial is a free-credit
// allowance in the plugin app's own trial wallet, and continuation is
// the plugin's own subscription only). It carries the highest version
// in the reviewed set, so the flat list appends it last (the ordering
// contract requires version order).
const invictaPluginTrialsMigrations = Object.freeze([
  Object.freeze({version:'20261225223000',name:'invicta_plugin_trials',sha256:'6ccb5f95f573506d623df748eeb5571e3cff14bbef9acebc0757cf7b1364ddaa'}),
]);

// Owner-approved narrow Auth NULL-token recovery; exact source is immutable.
const authNullTokenRepairMigration = Object.freeze({version:'20261225224000',name:'auth_null_token_repair',sha256:'54d9540d39d9839d40f424b22ac6f1743626bfad4e44ecb4ae7bac18e470cd70'});

// Registered Dec 25, 2026 for the studio step drain selection RPC.
// The migration file landed and was applied to production the same
// day, but — like paris_lease_heartbeat before it — it was never
// enrolled here, so the reviewed set was incomplete (production has
// the live select_studio_drain_runs_v1 function and no
// schema_migrations row for 20261225230000). Enrolling it makes the
// sanctioned apply path see the full set; the function definition
// is idempotent (create or replace).
const studioDrainSelectionMigrations = Object.freeze([
  Object.freeze({version:'20261225230000',name:'studio_drain_selection_rpc',sha256:'ec0b4e8d4259ff1725a2735f0f3035f67612010783e455bccc029b38215d048e'}),
]);

// Registered Dec 25, 2026 for the Invicta inspection lease cure: the
// PARIS lease pattern (heartbeat + reclaimer + the failure recorded
// on the row) applied to the workspace-inspection claim — a new
// heartbeat RPC, the claim recording an expired attempt before
// re-claiming it, and the finish recording a refused late settle.
const invictaInspectionLeaseReclaimMigrations = Object.freeze([
  Object.freeze({version:'20261225233000',name:'invicta_inspection_lease_reclaim',sha256:'31ce1be23afdc43a0fa00cb1a6a41ad323138105f4cbe750696c4161496d4183'}),
]);

// Owner-approved format-only replacement of the two infinite Auth bans.
const authFiniteBanRepairMigration = Object.freeze({version:'20261226001729',name:'auth_finite_ban_repair',sha256:'dddb2afaad37ab9b14f2e83276623552bb500f53c36fff18caf0593fb790f8aa'});

// Registered Dec 26, 2026 for the owner's priority mechanism (Elizabeth
// Greene, Dec 25, 2026: "it finishes priority first"): the priority
// marker + designation record on paris_code_repairs that the tick's
// dispatch ordering honors ahead of the general backlog.
const parisRepairPriorityMigrations = Object.freeze([
  Object.freeze({version:'20261226021000',name:'paris_repair_priority',sha256:'4f6cb8b64941f1ef5c6feba03dc51728473be159bd1d784b3c599560437ef62d'}),
]);

// Registered Dec 26, 2026 for the PARIS in-process executor (owner
// order, Dec 26, 2026: "take the fresh worker out and make PARIS be
// the worker"): the platform-issued run ledger (paris_inprocess_runs)
// and its run-id sequence (floor 9,000,000,000,000) that the
// in-process claim, drive, and run-provenance checks read and write.
// The SQL file landed with the executor (ee471aa6f5) but — like
// paris_lease_heartbeat before it — was never enrolled here, so the
// release schema jobs reported success while applying nothing for it
// and production had no table. It carries the highest version in the
// reviewed set, so the flat list appends it last (the ordering
// contract requires version order).
const parisInProcessRunsMigrations = Object.freeze([
  Object.freeze({version:'20261226073000',name:'paris_inprocess_runs',sha256:'2678b9a565dbf378992260cad6043ec4c54047d140ac42f5ff2a4f1e92f9b444'}),
]);

// Registered Dec 27, 2026 for the provider-joint fix (the drain chain
// in lib/ai/deadline-chain.ts): the crew wake-up's pg_net timeout rises
// from 300s to the drain tick's 900s budget, so a crew-woken drain is
// not severed at 300s while hosting reviews under the provider clamp.
// The SQL landed as a file (f41ebd94) but was never enrolled here, so
// the release schema jobs reported success while applying nothing for
// it — the same invisibility defect the paris_lease_heartbeat note
// above records. Applied to production Dec 27, 2026 via the Management
// API with its schema_migrations ledger row inserted in the same pass
// (prosrc read back at timeout_milliseconds 900000); enrolling it here
// makes the reviewed set complete. It carries the highest version in
// the reviewed set, so the flat list appends it last (the ordering
// contract requires version order).
const crewWakeDrainTimeoutMigrations = Object.freeze([
  Object.freeze({version:'20261227230000',name:'crew_wake_drain_timeout',sha256:'2e4fca611b6e2c5bfd2ee38196268f1f06b9914cfee27d32ffdc48d7888e652b'}),
]);
// Enrolled Dec 28, 2026 by the migration-enrollment sweep: three
// migrations landed and were applied to production on Dec 28, 2026
// (schema_migrations ledger rows present; for 20261228030000 the
// ledger's stored statement is byte-identical to this file) but were
// never enrolled here, so the reviewed set was incomplete — the same
// invisibility defect the crew_wake_drain_timeout note above records.
// 20261228030000 installs the hour-entries recompute trigger;
// 20261228040000 and 20261228043000 scope partners/public-read RLS
// policies that subquery privileged tables to the authenticated role.
// They sit between crew_wake_drain_timeout and invicta_platform_jobs
// in the flat list (the ordering contract requires version order).
const hoursRecomputeOnApprovalMigrations = Object.freeze([
  Object.freeze({version:'20261228030000',name:'hours_recompute_on_approval',sha256:'c06ef3d6e2891d82532e5003c631e78447cdb59e6e22c60075224d34985f2843'}),
]);
const partnersPublicReadPolicyRolesMigrations = Object.freeze([
  Object.freeze({version:'20261228040000',name:'partners_public_read_policy_roles',sha256:'b5cad25617e85086d5813457aa99cc3fdf89fe00b8b695a007a4547f03b53bff'}),
]);
const publicReadPolicyRolesSweepMigrations = Object.freeze([
  Object.freeze({version:'20261228043000',name:'public_read_policy_roles_sweep',sha256:'6efc085b9508371b0ccc01a7be64303becd5475d31272ec0bde7faff7ba9b66f'}),
]);
// Registered Dec 27, 2026 for the governed PARIS team workflow (owner
// ruling: one intake queue, one repair ID, one coordinator, shared
// status and logs, a test gate, and one deployment authority per
// repair). The migration adds only the append-only paris_repair_events
// log and its two service-role-only access functions; enrolling it
// here keeps the release schema path able to apply it (an un-enrolled
// file is silently skipped, per the crew_wake_drain_timeout note
// above). It carries the highest version in the reviewed set, so the
// flat list appends it last (the ordering contract requires version
// order).
const parisRepairEventsMigrations = Object.freeze([
  Object.freeze({version:'20261228060000',name:'paris_repair_events',sha256:'b0797f0fe4b881c179a4138546c37c9aeb85e0b5486dad2117478897748b31b6'}),
]);
// Registered Dec 28, 2026 for the Invicta platform-workspace lane
// (Dec 27, 2026 ruling: a general Studio job whose workspace is not
// connected runs in an Invicta-provided workspace — a connected
// workspace is a plugin option, never a wall). The SQL landed as a
// file (2fe02ad0) but was never enrolled here, so the release schema
// jobs silently skipped it — the same invisibility defect the
// crew_wake_drain_timeout note above records. Applied to production
// Dec 28, 2026 via the Management API with its schema_migrations
// ledger row inserted in the same pass (the invicta_platform_jobs
// table, both admission/transition RPCs, and the invicta-workspaces
// storage bucket read back); enrolling it here makes the reviewed
// set complete. It sits between crew_wake_drain_timeout and
// paris_repair_events in the flat list (the ordering contract
// requires version order).
const invictaPlatformJobsMigrations = Object.freeze([
  Object.freeze({version:'20261228050000',name:'invicta_platform_jobs',sha256:'e235ee05d611c03eec565894b18260f10d84bca2b0f81660afe504da5310b4ac'}),
]);

// Host-shop subscription eradication (Elizabeth's ruling, Dec 28, 2026:
// host shops are free; the charging machine's table goes). Migration
// 20261228070000 drops public.host_shop_subscriptions behind a zero-row
// guard (the table never held a row; no foreign keys, views, functions
// or triggers reference it). Applied to production Dec 28, 2026 via the
// Management API with its schema_migrations ledger row inserted in the
// same pass (drop verified by read-back: to_regclass returns null);
// enrolling it here makes the reviewed set complete. It follows
// paris_repair_events in the flat list (the ordering contract requires
// version order).
const hostShopSubscriptionEradicationMigrations = Object.freeze([
  Object.freeze({version:'20261228070000',name:'host_shop_subscriptions_eradication',sha256:'1d7d56e21c8d962ff811528b2c31c36b10dc3553a2562e4d23d2d4a51eb665c0'}),
]);
// Invicta fault-based refunds + two credit purses (owner rulings,
// Dec 28, 2026): creates public.invicta_failure_fault and re-points
// the browser admission functions at the invicta-work wallet. The
// file landed with the refund/take-away build but was never enrolled
// here, so the release schema path silently skipped it — the same
// invisibility defect. Applied to production Dec 28, 2026 by the
// migration-enrollment sweep via the Management API with its
// schema_migrations ledger row inserted in the same pass (all six
// functions read back; the classifier verified live against invicta /
// customer / unknown codes). It sits between
// host_shop_subscriptions_eradication and
// agent_queue_drain_inhouse_carrier in the flat list (the ordering
// contract requires version order).
const invictaFaultRefundsWorkPurseMigrations = Object.freeze([
  Object.freeze({version:'20261228120000',name:'invicta_fault_refunds_work_purse',sha256:'7be9d7d9de20c0ef6836504b75edf343ededa6467374804f375c4f04badf5f2b'}),
]);

// Agent queue drain in-house carrier (Dec 28, 2026): the drain route
// is the only host of drainStudioSteps (every Invicta customer lane),
// and its only clock was GitHub's */5 cron-scheduler sweep, which is
// not materializing for this repo — admitted platform jobs sat at
// 'reserved' with dispatch_id null for hours while no carrier came.
// Migration 20261228140000 gives the drain the same pg_cron + pg_net
// heartbeat PARIS got in 20261227070000 (that carrier whitelists only
// the PARIS routes). It follows host_shop_subscriptions_eradication
// in the flat list (the ordering contract requires version order).
const agentQueueDrainInhouseCarrierMigrations = Object.freeze([
  Object.freeze({version:'20261228140000',name:'agent_queue_drain_inhouse_carrier',sha256:'8888c433e410c6c97d60ed9ec9939f000ba997bd7cfc518b75ebbe8d1a69e94e'}),
]);

// HVAC workbook course-version continuity (Dec 28, 2026): scopes the
// two HVAC workbook slugs (hvac-epa608-guided-practice,
// hvac-technician-workbook-v2) to their assigned course versions in
// the workbook_assigned_read policy and can_edit_digital_workbook,
// and reactivates the guided-practice workbook where published
// assignments exist — the program-wide policy form is insufficient
// when two versions of a program coexist. The correction arrived as
// PR #3514's migration; under the no-PR regime the file lands on main
// directly and the PR is drift. Applied to production Dec 28, 2026
// via the Management API with its schema_migrations ledger row
// inserted in the same pass (policy and function read back against
// the production forms they replace). It follows
// agent_queue_drain_inhouse_carrier in the flat list (the ordering
// contract requires version order).
const hvacWorkbookCourseVersionContinuityMigrations = Object.freeze([
  Object.freeze({version:'20261228143500',name:'hvac_workbook_course_version_continuity',sha256:'43d8df435bc9ccaef1dd03be44ca61abb5073191d991e4c7c00b3426d665fddd'}),
]);

// Invicta weekly replenish + credit alerts (owner rulings, Dec 28,
// 2026): creates public.invicta_credit_alerts and lands the
// weekly_refill_to / work_weekly_refill_to catalog figures on the
// Pro and Business plan records. The migration file landed with the
// replenish build but was never enrolled here, so the release schema
// path silently skipped it and the alerts table was missing in
// production (schema-validation finding, Dec 28, 2026) — the same
// invisibility defect the invicta_platform_jobs note above records.
// Applied to production Dec 28, 2026 via the Management API with its
// schema_migrations ledger row inserted in the same pass (table and
// plan limits read back); enrolling it here makes the reviewed set
// complete. It follows hvac_workbook_course_version_continuity in
// the flat list (the ordering contract requires version order).
const invictaWeeklyReplenishMigrations = Object.freeze([
  Object.freeze({version:'20261228144500',name:'invicta_weekly_replenish',sha256:'c0e00a377471d5692666f33e1b0c832c1c2af59b496f76e9214fecb46d1a2bd1'}),
]);
// Enrolled Dec 28, 2026 by the migration-enrollment sweep. Four more
// Dec 28 migrations landed unenrolled and unapplied; each was
// verified against production before applying and was applied via
// the Management API with its schema_migrations ledger row inserted
// in the same pass, then read back:
// - 20261228150000 recreates invicta_failure_fault with the 17
//   'unknown'-class codes named explicitly (no behavior change;
//   classifier output verified identical after application).
// - 20261228160000 (invicta_work_credit_packs) seeds the three
//   work-purse pack products at the owner's prices (5000/20000/50000
//   cents, metadata purse 'work', autopay 2500/10000/25000); the
//   regular packs read back untouched.
// - 20261228180000 records the production definitions of the store
//   tables (products, user_entitlements, store_orders): pre-apply
//   fidelity verified — 46/15/22 columns, 8 constraints, 15 indexes
//   and all 21 policies match production exactly, and the file
//   executed cleanly inside a rolled-back transaction.
// - 20261228190000 records rpc_private.can_access_lesson: body,
//   security-definer flag, search_path, arguments and result verified
//   identical to production before applying (a pure restatement).
// They follow invicta_weekly_replenish in the flat list (the ordering
// contract requires version order).
// Repaired and enrolled Dec 28, 2026 (owner order: fix them, do
// not leave them): the two record migrations the sweep named
// defective are fixed at the root and enrolled below.
// - 20261228160000 record_course_lessons_production_definition
//   reused the work-packs version (the packs file landed first,
//   commit e83511d0; the record file landed 16 minutes later,
//   commit b601e268) — the ledger's version key and this set's
//   per-version source map cannot hold both. The record re-landed
//   under the free version 20261228160500 (entry below) and the
//   collided file is removed; its content was also re-extracted
//   from live production, because the first attempt's index,
//   policy, and trigger sections did not match the live table.
// - 20261228170000 record_lesson_progress_production_definition
//   was defective as landed (its lesson_progress_partner_read
//   statement was syntactically unbalanced and recorded a
//   superseded definition; its index census was short and one
//   permissive flag was wrong). The file was rewritten in place
//   under the same version (never applied or enrolled, so the
//   version was still free) from a fresh live-production
//   extraction. Both repaired files were executed against
//   production inside rolled-back transactions and the
//   in-transaction definitions diffed against production's --
//   zero differences -- then applied via the Management API with
//   their schema_migrations ledger rows inserted in the same
//   pass, and production read back unchanged. Repair report:
//   ~/workspace/gate-train/migration-repair-20261228.md.
const invictaFailureFaultParityMigrations = Object.freeze([
  Object.freeze({version:'20261228150000',name:'invicta_failure_fault_parity',sha256:'9247e5f55bb12545a94739d9c6fd7016b44472f7f1a110b557fb3afbd84aa090'}),
]);
const invictaWorkCreditPacksMigrations = Object.freeze([
  Object.freeze({version:'20261228160000',name:'invicta_work_credit_packs',sha256:'5d9659e4ff7aa1e37751ac83317642ed9f974c395fa0399d0b4428b828b58f58'}),
]);
const recordCourseLessonsProductionDefinitionMigrations = Object.freeze([
  Object.freeze({version:'20261228160500',name:'record_course_lessons_production_definition',sha256:'3cf46541468be7904296882d8fc7c0e9b3e36daf3543d6845397fe77c173cad2'}),
]);
const recordLessonProgressProductionDefinitionMigrations = Object.freeze([
  Object.freeze({version:'20261228170000',name:'record_lesson_progress_production_definition',sha256:'5a0c1cb8941dae57120e1dcd922cf4d664be63db35b880f1d8481cc4e0a9e09c'}),
]);
const recordStoreTablesProductionDefinitionMigrations = Object.freeze([
  Object.freeze({version:'20261228180000',name:'record_store_tables_production_definition',sha256:'8e074ed85c96c4d6baeb0890737c25fdb2595ad4702e37a8e5d8925c4b615517'}),
]);
const recordCanAccessLessonFunctionMigrations = Object.freeze([
  Object.freeze({version:'20261228190000',name:'record_can_access_lesson_function',sha256:'6c5531a3b695bee942166688403ad2f706303a35ce4aa1deae3787133819ff31'}),
]);
// - 20261228200000 (invicta_platform_blank_delivery_fault) recreates
//   invicta_failure_fault with INVICTA_PLATFORM_BLANK_DELIVERY added
//   to the 'invicta' branch: the rendered-content gate fails a
//   platform job whose staged page would render blank, and the
//   failure is Invicta-fault so the credit settle refunds it. Landed
//   with the Studio replay-view build (Dec 28, 2026); production
//   application rides the enrollment machinery like the Dec 28 set.
const invictaPlatformBlankDeliveryFaultMigrations = Object.freeze([
  Object.freeze({version:'20261228200000',name:'invicta_platform_blank_delivery_fault',sha256:'4c72bcea444b31a9dbcdb9cd024efd2d8e9194ad48c1d15b22e92a60a257e434'}),
]);
// - 20261228210000 (invicta_platform_phantom_asset_fault) recreates
//   invicta_failure_fault with INVICTA_PLATFORM_PHANTOM_ASSET_DELIVERY
//   added to the 'invicta' branch: the phantom-asset gate fails a
//   platform job whose staged page references a file the delivery
//   does not contain (the hero.jpg defect), and the failure is
//   Invicta-fault so the credit settle refunds it. Landed with the
//   Studio design-output fix (Dec 28, 2026).
const invictaPlatformPhantomAssetFaultMigrations = Object.freeze([
  Object.freeze({version:'20261228210000',name:'invicta_platform_phantom_asset_fault',sha256:'04fb9a18cef8599cb587e236cd3abdf507c2198a941811cd08b2a1e80f5662e8'}),
]);

// - 20261228220000 (invicta_platform_image_assets) recreates
//   transition_invicta_platform_job_v1 whole from 20261228120000
//   with image-extension plan files admitted (platform-created
//   pictures delivered inside a Studio job's package) and a
//   3,000,000-byte cap for those files; text files keep 60,000.
//   Owner direction Dec 28, 2026: "create the picture."
const invictaPlatformImageAssetsMigrations = Object.freeze([
  Object.freeze({version:'20261228220000',name:'invicta_platform_image_assets',sha256:'8bd06e8287ce2a1d879c3b74676125ffa5625cbb8a74adfe14498cfcbe25ff82'}),
]);

// - 20261229010000 (invicta_platform_split_receipt_phases) recreates
//   transition_invicta_platform_job_v1 whole from 20261228220000
//   with the record_plan completion-token cap scaled by the
//   receipt's `phases` count (the split invoke: one manifest call
//   plus one call per file, each inside the per-intensity cap,
//   summed into one receipt) and `phases` validated (integer
//   1..14) when present; checkpoints without `phases` validate
//   exactly as before. Owner direction Dec 28, 2026: split the
//   invoke so no one call carries a whole page.
const invictaPlatformSplitReceiptPhasesMigrations = Object.freeze([
  Object.freeze({version:'20261229010000',name:'invicta_platform_split_receipt_phases',sha256:'c61b71a7e678d4d6db9307f00a1099c28b3494e83faf8acb05b970f96da07dd8'}),
]);

// Registered Dec 28, 2026 for the PARIS queue completion program
// (owner ruling: fix the 54-row duplicate group entirely safely).
// Migration 20261229020000 adds duplicate_of_repair_id to
// paris_code_repairs -- the row-to-row link the Dec 27 reconciliation
// found missing -- plus the counting rule that ships in the
// supervision route (a row counts toward verified totals only when
// duplicate_of_repair_id is null). Additive and reversible; no row is
// moved into or out of 'verified' by it, and the Dec 27 superseded
// rule is untouched. It carries the highest version in the reviewed
// set, so the flat list appends it last (the ordering contract
// requires version order).
const parisRepairDuplicateLinkMigrations = Object.freeze([
  Object.freeze({version:'20261229020000',name:'paris_repair_duplicate_link',sha256:'3f026777c92f19d5f6f45107f6b6a7ec64ac4f2e77ebb8ba43553761191db55f'}),
]);

// Registered Dec 29, 2026 for the subscription GPU gate and the
// internal usage control (owner rules, Dec 28, 2026, 11:51 PM ET
// and Dec 29, 2026, 12:01-12:03 AM ET). Migration 20261229030000
// adds provider_usage_ledger.inference_tier (the tier that served
// each metered call, per account) with the 14-argument
// record_provider_usage_v1 overload that writes it — the
// 13-argument original stays untouched — and the internal-usage
// tables (internal_usage_limits, internal_usage_events) behind
// lib/ai/internal-usage.ts. Additive only; it carries the highest
// version in the reviewed set, so the flat list appends it last
// (the ordering contract requires version order).
const invictaUsageTierAndInternalUsageMigrations = Object.freeze([
  Object.freeze({version:'20261229030000',name:'invicta_usage_ledger_inference_tier_and_internal_usage',sha256:'4aad29db0e0e35aa4bbc8a5d6ea1d9c9315daa25e4693933822fea911698360d'}),
]);

// Registered Dec 29, 2026 for the verdict-fold completion (owner
// ruling Dec 28, 2026: the dissent law). Migration 20261229040000
// re-creates guard_paris_execution identical to production except
// two changes: 'crewDissent' joins the checkpoint-append leg's
// movable verification keys, and one new leg admits the dissent
// re-engagement (validating -> patching with the planner checkpoint
// continuing the judged candidate's exact branch, head, and base,
// the dissent record riding the write). Proven against production
// with rolled-back probes before landing: the handler's three
// writes were rejected (PARIS_IMMUTABLE_OWNER /
// PARIS_INVALID_TRANSITION) under the old guard and are admitted
// under the new one, while a checkpoint continuing a different head
// is still refused. It carries the highest version in the reviewed
// set, so the flat list appends it last (the ordering contract
// requires version order).
const parisDissentReengagementGuardMigrations = Object.freeze([
  Object.freeze({version:'20261229040000',name:'paris_dissent_reengagement_guard',sha256:'57e72d0bfe17fe4f886d49565bd836cca0b5e95d6c580e79e2b0e5a73d3d189c'}),
]);

// Registered Dec 29, 2026 for the guard proof diagnostics fix (owner
// ruling Dec 29, 2026: "Fix the guard so it doesn't reject").
// Migration 20261229140000 re-creates guard_paris_execution identical
// to the dissent body except the one combined stale check is split
// into per-element checks: every rejection still raises exactly
// PARIS_STALE_EXECUTION, but the error DETAIL now names the element
// (proof / revision / from / id / run) with the expected and supplied
// values, and spellings of the same value (JSON number vs string for
// the bigint elements, either uuid case for the id) are accepted.
// The Dec 29 close-and-link was rejected twice -- no proof, then a
// proof missing 'run' -- with no way to tell which element failed.
// This landing also updates the execution-guard body pin in
// verifyExecutionGuard above in the same pass, keyed on this version
// and on 20261229040000 (whose landing left the pin on the
// lease-window body). It carries the highest version in the reviewed
// set, so the flat list appends it last (the ordering contract
// requires version order).
const parisGuardProofDiagnosticsMigrations = Object.freeze([
  Object.freeze({version:'20261229140000',name:'paris_guard_proof_diagnostics',sha256:'aa6769abd7e1c49b8cd104fc70c90b2dd107653d184163227f33f7d676501559'}),
]);

// Registered Dec 29, 2026 for the Stripe webhook-row retirement (owner
// ruling Dec 29, 2026: retire the stripe rows and put in the new rows
// we already have). Migration 20261229150000 archives the 3 historical
// 'stripe' rows from webhook_events_processed verbatim, removes them
// from the live ledger, and narrows
// webhook_events_processed_provider_check to the current provider set
// — the one narrowing 20261224200000 deliberately left undone pending
// this ruling. It carries the highest version in the reviewed set, so
// the flat list appends it last (the ordering contract requires
// version order).
const stripeWebhookRetirementMigrations = Object.freeze([
  Object.freeze({version:'20261229150000',name:'retire_stripe_webhook_events',sha256:'fac006c67762eba9f27de8a63862d15cc718d7bf41261329019b06e501da1264'}),
]);

// Registered Dec 29, 2026 for the Prestige cosmetology store product
// activation (owner ruling Dec 29, 2026: the $275 course's mailto-only
// 'Request cohort invoice' dead end becomes a real purchase path).
// Migration 20261229160000 inserts/activates the
// prestige-elevation-cosmetology products row at exactly $275.00,
// following the EPA 608 bundle activation pattern of
// 20261213090000, so the product page's buy link renders and the
// existing PayPal cart checkout can sell it. It carries the highest
// version in the reviewed set, so the flat list appends it last (the
// ordering contract requires version order).
const prestigeCosmetologyStoreProductMigrations = Object.freeze([
  Object.freeze({version:'20261229160000',name:'activate_prestige_cosmetology_store_product',sha256:'17edd056fd148916490911af4f04bdbd69eda0c5f6f7b2aedfad8d57cbbad460'}),
]);

// Registered Dec 29, 2026 for the Reese Ewing video progress-save fix
// (repair 77bf21b0-d3d4-4b00-90df-4befb1940e7a; owner directive Dec 29,
// 2026: fix it now and make sure no one else is experiencing it).
// Migration 20261229170000 re-creates
// private.can_access_course_lesson — the gate inside every
// learner_video_progress / learner_video_notes policy — identical to
// the production body except one added branch: the canonical
// program_enrollments resolution (learner matched by user_id OR
// student_id, revoked_at IS NULL, the platform's accepted status set,
// course matched directly or through the enrollment's program) joins
// the two legacy branches (unexpired course_access; non-cancelled
// course_enrollments), which are carried over unchanged. Production
// readbacks proved the gate never consulted program_enrollments, so a
// learner whose only enrollment is canonical was denied her first
// progress save on every new lesson (RLS WITH CHECK -> PostgREST
// 42501 -> "Playback progress could not be saved."). The policies
// themselves are untouched. It carries the highest version in the
// reviewed set, so the flat list appends it last (the ordering
// contract requires version order).
const learnerVideoAccessProgramEnrollmentMigrations = Object.freeze([
  Object.freeze({version:'20261229170000',name:'can_access_course_lesson_program_enrollments',sha256:'ffead67fa39aa18142b986c47946422fa077b66f8cfdb63d6fa563957a08e409'}),
]);

// Registered Dec 29, 2026 for the wrong-deny pattern sweep, DB-side
// fixes D1-D3 (Elizabeth's directive Dec 29, 2026: hunt the same
// wrong-deny pattern as the video-progress gate everywhere it exists
// and fix every proven instance additively). Production expressions
// were read back by Rio on Dec 29, 2026 (pg_policies and
// pg_get_functiondef, each run twice, pairs agreed) before any of
// these shipped. Each migration carries its production expression
// over character-identical and appends ONE canonical
// program_enrollments OR-branch (user_id OR student_id, revoked_at
// IS NULL, the accepted status set, course matched directly or
// through the enrollment's program), so newly ineligible is zero by
// construction on every one.
// D1: the four enrolled-read policies (flashcards,
// practice_activities, course_module_settings, lesson learning
// objects) whose USING expressions read course_enrollments alone.
const wrongDenyEnrolledReadMigrations = Object.freeze([
  Object.freeze({version:'20261229190000',name:'wrong_deny_enrolled_read_policies_program_enrollments',sha256:'7e2871d9c3de1c1376cba5ecd43f73ddea0b33485b6f51252d5eea6511cfdce5'}),
]);

// D2: the HVAC workbook pair - can_edit_digital_workbook and
// workbook_assigned_read - whose slug branch additionally required a
// legacy course_enrollments row on the exact published course
// version; the legacy EXISTS gains a canonical OR-twin resolving the
// same exact course. This migration supersedes the
// can_edit_digital_workbook body again, so the hvacInstructorReadQuery
// pin below moves to this successor body's md5 in the same change.
const wrongDenyHvacWorkbookMigrations = Object.freeze([
  Object.freeze({version:'20261229191000',name:'wrong_deny_hvac_workbook_program_enrollments',sha256:'e82bf270560800a2ddbb1973ab1e6b458641b4560554c22a296eef7003c6d163'}),
]);

// D3: the RESTRICTIVE holder_lesson_enrollment_required policy on
// course_lessons, whose enrollment branch read course_enrollments
// alone (exposure limited to program_holder profiles; every other
// branch is carried over character-identical).
const wrongDenyHolderLessonMigrations = Object.freeze([
  Object.freeze({version:'20261229192000',name:'wrong_deny_holder_lesson_program_enrollments',sha256:'d6656f2d0007fb634e51f1585f2fd86d449b936a4963a38cd05bd051a9891811'}),
]);

// Registered Dec 29, 2026 as the correction to the Reese Ewing video
// progress-save fix above. Migration 20261229170000 was verified as
// additive against a transcription of the production body that
// matched the repo's founding definition; production had drifted
// from that text - its course_enrollments branch also requires
// ce.revoked_at IS NULL, and its legacy parts render the caller as
// (select auth.uid()). The shipped migration therefore widened the
// legacy branch (a revoked course_enrollments row with a
// non-cancelled status passed the gate). Migration 20261229193000
// restores the legacy text exactly and carries the canonical
// program_enrollments branch from 20261229170000 unchanged, so the
// net effect versus the pre-fix production gate is the canonical
// branch alone. It carries the highest version in the reviewed set,
// so the flat list appends it last (the ordering contract requires
// version order).
const canAccessCourseLessonRevokedRestoreMigrations = Object.freeze([
  Object.freeze({version:'20261229193000',name:'restore_course_enrollments_revoked_gate',sha256:'a1c9fb0d56ee731cf11247e2038ea4958ae71388fd7f5a136a66908908d3ba2b'}),
]);

// D1 correction: 20261229190000 spelled the four enrolled-read
// policies' admin check from the ledger-reconstruction file
// (public.is_admin(), unwrapped auth.uid()); Rio's direct production
// readback (Q3, pg_policies, twice, agreed) shows production stores
// rpc_private.is_admin() and the wrapped ( SELECT auth.uid() AS uid )
// form. This migration restates the four policies from the
// readback-verbatim legacy text; the canonical branch is unchanged
// from 20261229190000. Highest version in the reviewed set; appended
// last in the flat list (version order).
const wrongDenyEnrolledReadCorrectionMigrations = Object.freeze([
  Object.freeze({version:'20261229194000',name:'wrong_deny_enrolled_read_admin_check_correction',sha256:'59d3d26fe00434d00c3af2927f8e212e0e2e20aaa8ff5c46f8b77a10c7eca3aa'}),
]);

// D4: rpc_private.course_pacing_start - canonical-first, but its
// branch 1 matched program_enrollments on the direct course_id
// only, so a learner whose canonical enrollment reaches a paced
// course only indirectly (program-only row; the course via
// courses.program_id or a program_courses link) got NULL and
// get_my_course_pacing raised COURSE_ENROLLMENT_REQUIRED. The
// migration is built from Rio's verbatim pg_get_functiondef
// re-read of the TRUE live body (Dec 29, 2026, run twice, agreed) -
// the earlier Q2 readback text of this function was stale and is
// not used. Branch 1 and branch 2 are carried over token-identical;
// the new branch 1b sits between them with branch 1's own status /
// revoked rules and start-date chain. Rio's production census
// (Dec 29, 2026): 27 of 182 indirect-only candidate pairs gain a
// pacing start; every already-served pair keeps its value (branch 1
// still wins first, branch 2 still serves legacy-only learners).
// Highest version in the reviewed set; appended last in the flat
// list (version order).
const wrongDenyCoursePacingIndirectionMigrations = Object.freeze([
  Object.freeze({version:'20261229195000',name:'wrong_deny_course_pacing_start_program_indirection',sha256:'c6df8cb54b10c4f11107ca86443b73105483eeab83b4da035f6f54ddf40a8594'}),
]);

// Invicta general (Deep) job staging table (owner ruling, Dec 29,
// 2026: the Deep job's plan/staging state belongs in a real table,
// not a JSON dictionary and not carried by a function). Migration
// 20261229200000 creates public.invicta_general_job_files -- one row
// per planned file, written by the job as it works -- moves the
// plan header onto invicta_general_jobs columns (base_sha, branch),
// backfills every existing plan from its checkpoint, and recreates
// transition_invicta_general_job_v1 so record_plan writes rows and
// the staged transition validates and marks them (the table's CHECK
// constraints carry the per-file admissibility rules the function
// used to embed, including the image extensions from
// 20261229180000). Highest version in the reviewed set; appended
// last in the flat list (version order).
const invictaGeneralJobStagingTableMigrations = Object.freeze([
  Object.freeze({version:'20261229200000',name:'invicta_general_job_staging_table',sha256:'9e52f7f9d80c8c6d6d8be78d91290f6387d2583557d49e758b4a21211c460880'}),
]);

// Invicta general-lane correction-loop receipts (Dec 29, 2026).
// Migration 20261229210000 recreates transition_invicta_general_
// job_v1 with exactly two record_plan changes: the completion
// cap scales by the receipt's `phases` (the executor's in-job
// correction loop sums up to GENERAL_CORRECTION_TURN_LIMIT
// invokes under the one dispatch, mirroring the platform lane's
// 20261229010000 rule), and the already-recorded-receipt guard
// refuses only an actual inference receipt (model_receipt ?
// 'dispatchId') instead of any model_receipt content — the
// metering rollup (record_provider_usage_v1 ->
// rollup_run_actual_cost) merges its cost summary into that
// column the moment an invoke is metered, so the old guard
// refused every real job before any plan could be recorded.
// Highest version in the reviewed set; appended last in the flat
// list (version order).
const invictaGeneralCorrectionLoopMigrations = Object.freeze([
  Object.freeze({version:'20261229210000',name:'invicta_general_correction_loop_receipts',sha256:'6afab374ef9f43ec73933cce3fd9de9589af2a7823487df9e4946771f96dec3b'}),
]);

// Execution controls (owner-directed emergency stop, Dec 29, 2026).
// Migration 20261229220000 creates public.execution_controls -- one
// row per execution scope (global / invicta / paris) carrying the
// owner's stop switch for the job execution paths. The Invicta job
// gate and the Dev Studio step drain read it before starting new
// work; a stop is a pause, never a failure. Highest version in the
// reviewed set; appended last in the flat list (version order).
const executionControlsMigrations = Object.freeze([
  Object.freeze({version:'20261229220000',name:'execution_controls',sha256:'2dd59715e8f771dcbea37c4fbb1bebf93ac86ecac425a79b624fb8a8fc09e1f7'}),
]);

// Invicta convergence-exhaustion fault (Dec 30, 2026). Migration
// 20261230010000 recreates invicta_failure_fault with the four
// convergence-exhaustion codes (INVICTA_BROWSER_STEP_BUDGET_
// EXHAUSTED and the three lanes' NO_VALID_CHANGE) moved from
// 'unknown' to 'invicta', so a job whose bounded platform loop
// exhausts without converging settles refunded under the owner's
// fault law instead of keeping the charge. Highest version in the
// reviewed set; appended last in the flat list (version order).
const invictaConvergenceExhaustionFaultMigrations = Object.freeze([
  Object.freeze({version:'20261230010000',name:'invicta_convergence_exhaustion_fault',sha256:'e4366e31c0b4383ce4c9e0c290837bcdf2d257a5f20427e779583686ae0e6fc0'}),
]);

// Course-video scheduler route (Dec 30, 2026). Migration
// 20261230020000 re-points private.wake_course_video_worker from
// the retiring elevate-admin-migration run.app URL to the clean
// elevate-admin service (same /api/internal/videos/process-queue
// route); the every-minute pg_cron job calls the function by name
// and is unchanged. Highest version in the reviewed set; appended
// last in the flat list (version order).
const courseVideoSchedulerCleanAdminMigrations = Object.freeze([
  Object.freeze({version:'20261230020000',name:'route_course_video_scheduler_to_clean_admin',sha256:'c86447e85cafa84866eb94644d9b955e1b73f74f5dc52382c3c4dd98843821b6'}),
]);

// Invicta general-lane receipt proof + staged preview (Dec 30,
// 2026 — the §5 proof job). Migration 20261230030000 recreates
// transition_invicta_general_job_v1 from the production definition
// with exactly two changes: record_plan REQUIRES the
// correction-loop receipt's `phases` (a phases-less receipt — the
// signature of an executor that predates the correction loop — is
// refused instead of staging silently, as the Dec 30 proof job's
// stale-build receipt did), and the staged terminal projection
// sets the run's preview_url, mirroring the platform lane, so a
// staged general job's Studio page has its preview. Highest
// version in the reviewed set; appended last in the flat list
// (version order).
const invictaGeneralReceiptPhasesPreviewMigrations = Object.freeze([
  Object.freeze({version:'20261230030000',name:'invicta_general_receipt_phases_and_preview',sha256:'b355dffdc2f7346a4176eb3e392aa4b5ab3b82d2107cea0a61e5c22c300085ad'}),
]);

// Workbook edit access (Dec 30, 2026, line-by-line fix program
// item J-01): migration 20261230134500 carries the Dec-29
// can_edit_digital_workbook body character-identical and adds one
// enrollment proof — an active/completed, unrevoked
// course_enrollments row in a published, active course of the
// workbook's own program — for every workbook, not only the two
// HVAC slugs. It was applied directly to production by that
// program (the production body md5 31d6bda7e3ab1617a971f9c18309fac9
// is byte-identical to this file's function body) without a
// schema_migrations ledger row and without enrollment here, which
// left the hvacInstructorReadQuery pin pointing at the superseded
// Dec-29 body and final verification failing on every run.
// Registering it makes the reviewed set complete (the Dec-24
// ledger-reconciliation precedent above): the sanctioned apply
// path records the ledger row, and the single CREATE OR REPLACE
// makes the replay a no-op. This migration supersedes the
// can_edit_digital_workbook body again, so the
// hvacInstructorReadQuery pin below moves to this successor
// body's md5 in the same change. Highest version in the reviewed
// set; appended last in the flat list (version order).
const workbookEditAccessCourseEnrollmentsMigrations = Object.freeze([
  Object.freeze({version:'20261230134500',name:'workbook_edit_access_course_enrollments',sha256:'5104f28d5df959597e564d99b8f2b874889e6e1e1672efe3a80c0f5f6fd5ddf2'}),
]);

// Registered Dec 30, 2026 (unfinished-code sweep 2, finding F-1): the
// 2026-09-05 Course Builder generation pause seed
// (20260905120000) was a temporary measure while the single-authority
// architecture deployed; that consolidation landed, but no writer for
// system_settings.course_builder_generation_paused ever existed, so the
// pause could never be lifted through the product. This migration
// performs the resume the seed promised ("Resuming is an explicit
// operator action"); the operator surface itself is the new admin
// writer on POST /api/admin/courses/health
// (setCourseBuilderGenerationControl). Highest version in the reviewed
// set; appended last in the flat list (version order).
const courseBuilderGenerationResumeMigrations = Object.freeze([
  Object.freeze({version:'20261231021500',name:'unpause_course_builder_generation',sha256:'cb9931a05dd35f66b8a0441239c2c4465150e4d4d93d87d3a171d98989c182e9'}),
]);

// Registered Dec 30, 2026 (owner ruling: "go ahead and push the community
// worker"): the publish migration file and the authored program record
// landed without a reviewed entry, so the sanctioned apply path skipped
// the migration and the public.programs row for chw-cert was never
// created/corrected in production. Registering it makes the reviewed set
// complete (the Dec-24 ledger-reconciliation precedent above).
// Registered Dec 30, 2026: applying 20261231023000 is rejected by
// production's publication-readiness guard because program chw-cert has a
// published catalog outline but no linked course passing
// course_publication_ready. This follow-up builds the real CHW course
// (5 modules / 31 lessons of authored curriculum from the program record)
// and fixes the program title the pinned UPDATE never sets. Versioned
// immediately before 20261231023000 so the reviewed apply order builds
// the course first, then the price update passes the guard.
const chwCourseAndTitleMigrations = Object.freeze([
  Object.freeze({version:'20261231022500',name:'build_chw_course_and_fix_program_title',sha256:'4ee13d11e5bc2f4b671434e40881decffe85dcd898fda6d038ae8153ad2d8e11'}),
]);

const publishCommunityHealthWorkerMigrations = Object.freeze([
  Object.freeze({version:'20261231023000',name:'publish_community_health_worker',sha256:'1e2a95a32c5aee24c1a23a0e77029d89ab079ea21c99ac666ef1fb94c349dcc0'}),
]);

// Registered Dec 30, 2026: sweep 2's partner upload-token fix landed the
// migration file and the admin upload-link route without a reviewed
// entry. The route's update payload names partners.upload_token, which
// the live-production Supabase mutation audit rejects until the reviewed
// set applies the column. Registering it makes the reviewed set complete.
const partnerUploadTokenMigrations = Object.freeze([
  Object.freeze({version:'20261231030000',name:'partner_upload_token',sha256:'df6c7f61a77cebe9487c7fef62d161077cb261202c8c48a22e50985ae1ee1831'}),
]);

// Registered Dec 30, 2026 (owner ruling): drop the retired Stripe
// schema now that dd75f31c repointed every live runtime reference to
// the provider_* twin columns. Highest version in the reviewed set;
// appended last in the flat list (version order). SEQUENCING: this
// migration is applied only after a serving build containing dd75f31c
// is verified on the services' /api/health surfaces — the previously
// serving build still wrote stripe-named columns. See the migration
// header for the census, the drop set, and the named exclusions.
const stripeSchemaDropMigrations = Object.freeze([
  Object.freeze({version:'20261231040000',name:'drop_retired_stripe_schema',sha256:'4711bf39527f31e538cc42c800b6a4284ac64a5e0150d0a36e8fd68cf5b419e8'}),
]);

// Registered Dec 30, 2026 (cross-shop isolation verification, adjacent
// defect): the live body of check_partner_document_completion — the
// original 20260124000001 definition, never superseded in production —
// tests document expiry against doc.expires_at, a column that does not
// exist on partner_documents (the column is expiration_date). Every call
// failed with 42703, breaking partner document inserts/acceptance via
// trigger_auto_activate_partner and the host-shop staff-review path.
// This migration replaces the function with identical logic and the
// expiry predicate corrected to doc.expiration_date. Highest version in
// the reviewed set; appended last in the flat list (version order).
const partnerDocumentCompletionExpirationMigrations = Object.freeze([
  Object.freeze({version:'20261231043000',name:'fix_partner_document_completion_expiration_column',sha256:'64d8f0528e05f6cbde7c1c8ae96a1c30242c03d16f18b9234759c6b4d6f61f13'}),
]);

// Registered Dec 30, 2026 (signed-in lesson-player walk): two guarded
// corrections proven live during the walk. (1) module_completion_rules
// whose required checkpoint lesson lives in the SAME module can never be
// satisfied — the module stays locked until its own final checkpoint is
// passed — which locked Business & Entrepreneurship (all 5 modules),
// EPA 608 (final module) and Welding Foundations (final module) to new
// learners; the migration shifts each such rule to the previous module's
// checkpoint and clears a first module's, guarded on the self-referential
// condition so re-running is a no-op (the same correction was applied to
// production data during the walk and verified: zero self-referential
// rules remain). (2) enqueue_active_apprentice_for_rapids fell through
// its NULL program_slug guard into a CASE with no matching WHEN, killing
// active enrollment inserts with SQLSTATE 20000; the function is
// re-created with the one-line NULL guard, body otherwise identical to
// production. App-side companion fix: /api/enrollments/create now writes
// program_id + program_slug (commit 4fd0a6d2).
const lessonWalkEnrollmentGuardMigrations = Object.freeze([
  Object.freeze({version:'20261231044500',name:'lesson_walk_enrollment_guards',sha256:'cdaa63dd1bbebc695b559b3aec93140d0ab3046b84c0dc1d4d932c19265816d4'}),
]);

// Registered Dec 30, 2026 (owner ruling): rename the 31 Stripe-named
// columns/tables the drop migration had to exclude (live objects still
// read them) to the platform's provider_* payment naming. 23 columns
// converge onto their in-sync provider twins; store_entitlements gets
// a true rename; two tables and three RPCs are renamed with every
// dependent view/trigger/function updated in the same transaction.
// Highest version in the reviewed set; appended last in the flat list
// (version order). SEQUENCING: applies after 20261231040000 (the drop)
// in version order; the two migrations are object-disjoint. Proven
// behavior-identical against production in a rolled-back transaction
// (17/17 before/after smokes equal) before landing.
const stripeIdentifierRenameMigrations = Object.freeze([
  Object.freeze({version:'20261231050000',name:'rename_retired_stripe_identifiers_to_provider',sha256:'69982b0e390d968782d2ebbc0dde76940779b99b6c746c97351dcd197cb719a4'}),
]);

// Registered Dec 30, 2026 (owner order): the Indeed job-postings
// register behind Admin /jobs/indeed. Creates public.indeed_job_postings
// (our own company hiring, distinct from partner job_postings) with RLS
// enabled and no public policies — all access is through Admin server
// routes on the service-role client. Seeds exactly one row: the Jasper
// cleaner posting the owner approved that night ($25/hour, Tuesdays,
// Jasper MO, starts 2027-02-01), as a draft — it goes live on Indeed
// only when staff post it there after the AST award.
const indeedJobPostingsMigrations = Object.freeze([
  Object.freeze({version:'20261231053000',name:'indeed_job_postings',sha256:'a85352fb9453c568ee2d0320454a589489a0d5eadcd1bda166c6c14676e22c24'}),
]);

// Registered Dec 31, 2026 for machinery-finish Item 5 (proof repair
// 6c9d2907-7997-4ad2-b3df-a7b3b2b4b331 parked after landing crew
// convergence and building its candidate). Migration 20261231120000
// re-creates guard_paris_execution identical to production
// (20261229140000) except the in-process evidence leg: the movable
// verification keys gain inProcessValidationWait, inProcessCiRerun and
// inProcessRebase (the Dec-30 validator's own progress records, whose
// first stamp the old leg rejected with PARIS_INVALID_TRANSITION),
// and the candidate may change only in the exact rebase shape those
// writes carry. This landing also updates the execution-guard body
// pin in verifyExecutionGuard in the same pass, keyed on this
// version. It carries the highest version in the reviewed set, so
// the flat list appends it last (the ordering contract requires
// version order).
const parisInprocessValidationEvidenceMigrations = Object.freeze([
  Object.freeze({version:'20261231120000',name:'paris_inprocess_validation_evidence',sha256:'ca019c5d1a1071d15ba6932bc4cd7a51fb50e155df0380bc50688cd17ebd43cb'}),
]);

// Registered Dec 31, 2026 (promotion drive): production's
// save_website_builder_site body was replaced outside the reviewed
// path at some point after 20261129131432 installed it — the live body
// deletes the website_publications snapshot on an unpublish save.
// Controller 52950358021's final verification failed on the readback
// mismatch (REVIEWED_MIGRATION_SCHEMA_READBACK_FAILED,
// publication_functions_match) once the 20261231044500 repair let the
// migration phase complete. This migration re-installs the exact live
// body through the reviewed path (a no-op against production as
// installed); the final-verification readback selects its body pin
// by installed history (websiteSaveBodyDigest). It carries the
// highest version in the reviewed set,
// so the flat list appends it last (the ordering contract requires
// version order).
const websiteSaveUnpublishSnapshotMigrations = Object.freeze([
  Object.freeze({version:'20261231130000',name:'save_website_builder_site_unpublish_snapshot',sha256:'4ce1fdfafe18760d5021ba1aa642a938628f729526e1a7219214edeed45122e4'}),
]);

// Registered Jan 1, 2027 (release-train promotion drive): the unified
// AI engineering team registry reconciliation (owner-adopted spec,
// Jan 1, 2027; landed as ab90a90e). It creates the ELLIS registry row
// and records the adopted spec roles and capabilities for PARIS,
// ELLIE, LIZZY and ZORA in public.ai_agents. It was landed without a
// reviewed registration, so the sanctioned apply path treated it as
// invisible and no controller run could apply it; registering it here
// makes the reviewed set complete. It carries the highest version in
// the reviewed set, so the flat list appends it last (the ordering
// contract requires version order).
const unifiedTeamRegistryMigrations = Object.freeze([
  Object.freeze({version:'20270101150000',name:'unified_team_registry_reconciliation',sha256:'2750ef04124a56e1fa6ac6bff05af20a99ceb5b5303be54a0b6a643054f28db7'}),
]);
// Registered Jan 2, 2027 (PARIS persona split, code level — the open
// item migration 20270101150000 named): creates the second PARIS
// registry identity, slug 'paris-engineering' (role
// 'engineering_orchestration'), so the privileged engineering surface
// resolves to its own ai_agents row in lib/devstudio/os/task-runner.ts
// while 'paris' keeps the public_guide surface. Its version sits
// between the registry reconciliation and the permission-map
// migration, so the flat list keeps version order.
const parisPersonaSplitMigrations = Object.freeze([
  Object.freeze({version:'20270102030000',name:'paris_engineering_persona',sha256:'b53487c7ceade92daf5b9fe26e24a4d6bf4a2831964c1818cd8bb57627651557'}),
]);
// Registered Jan 1, 2027 (unified-team permission-map / ELLIS lane /
// dead-table rewire drive): populates the least-privilege,
// lane-scoped ai_agents.permissions maps the runtime reads
// (lib/ai/agent-permissions.ts), repoints the
// agent_task_assignments.agent_id FK from the empty
// workforce_agents table at ai_agents, and widens the
// ai_agent_status CHECK vocabulary to the real team (PARIS + ELLIS;
// derived 'idle'/'error' statuses) so the rewired writers can
// record real work. It carries the highest version in the reviewed
// set, so the flat list appends it last (the ordering contract
// requires version order).
const agentPermissionMapMigrations = Object.freeze([
  Object.freeze({version:'20270103090000',name:'agent_permission_maps_and_dead_table_rewire',sha256:'d2dcebf3f3d5ac2cf12614a0e81e443560bd58a6872e7c9a30433b48398d7802'}),
]);
// Registered Jan 2, 2027 (release-train final-verification drive):
// controller 53269161078's schema leg failed final verification with
// REVIEWED_MIGRATION_HOLDER_PROJECTION_READBACK_FAILED. Production's
// license_agreement_acceptances carries the trigger
// trg_sync_program_holder_mou_acceptance_v1 again even though
// 20261207070359 retired it, 20261207070400 re-asserted the retirement
// (its three restrictive policies are live in production), and both
// versions are recorded in the production ledger with the exact DROP
// statement. No ledger version after 20261207070400 creates the
// trigger, and no code path in this repository creates it: the
// binding was re-created by a direct apply outside the migration
// ledger after the retirement. This migration re-executes the
// retirement through the reviewed path so the ledger and the live
// catalog agree; it is idempotent and drops only the trigger,
// exactly as the original retirement did (the orphaned function
// stays, as the original left it). It carries the highest version
// in the reviewed set, so the flat list appends it last (the
// ordering contract requires version order).
const holderMouProjectionResidualRetirementMigrations = Object.freeze([
  Object.freeze({version:'20270103120000',name:'retire_residual_unscoped_holder_mou_projection',sha256:'19a8e502f107024e990c71711f51c0168958332ac74cd7a11209985d0bbd1e90'}),
]);
// Registered Jan 2, 2027 (release-train final-verification drive,
// second stall behind the holder projection): with the holder
// read-back green, controller 53278479557's schema leg failed at
// REVIEWED_MIGRATION_HVAC_WRITTEN_READBACK_FAILED. Clause 6 of
// hvacWrittenQuery pins md5 e7292d1b... for the qual of the
// hvac_service_call_private policy on interaction_progress, and
// public.hvac_service_call_owner() embeds the same pin at runtime.
// Production's live policy deparses to 8295fa02...: it was created
// in the direct-apply era by a path that rewrote auth.uid() into a
// subquery (( SELECT auth.uid() AS uid )), while the reviewed
// migration 20261210160500's own text -- the ledger's recorded
// statement, byte-identical -- deparses to the pinned e7292d1b...
// on production's current deparser (proven with a rolled-back
// scratch policy created from the exact text). The forms are
// semantically identical; only the stored expression differs. This
// migration recreates the policy from the exact reviewed text so
// the live catalog matches the reviewed form. No pin changes, no
// function changes. It carries the highest version in the reviewed
// set, so the flat list appends it last (the ordering contract
// requires version order).
const hvacServiceCallPolicyCanonicalMigrations = Object.freeze([
  Object.freeze({version:'20270103123000',name:'restore_canonical_hvac_service_call_policy',sha256:'5afe59b4d3a05635b390959ab4e4738bd2fe699bb64a7130c71c09514a9d672d'}),
]);
// Registered Jan 2, 2027 (release-train final-verification drive,
// third stall in the same family): with the HVAC read-back green,
// controller 53283039442's schema leg failed at
// REVIEWED_MIGRATION_STUDIO_REVIEW_SCHEMA_READBACK_FAILED. The
// studio review query's completed_audit_index clause requires the
// superseded unique index ai_tool_runs_idempotency_uq to be ABSENT:
// migration 20261207115742 created its narrower replacement
// (ai_tool_runs_idempotency_unique, completed rows only) and dropped
// the old index, and the version is ledger-recorded with that exact
// DROP INDEX statement -- but the old index still exists in
// production, constraining non-completed rows more strictly than
// the reviewed design allows. Its only creators are the two August
// 2026 hardening migrations it superseded; nothing re-creates it.
// This migration drops it idempotently. Highest version in the
// reviewed set; the flat list appends it last.
const studioReviewResidualIndexDropMigrations = Object.freeze([
  Object.freeze({version:'20270103133000',name:'drop_residual_ai_tool_runs_idempotency_index',sha256:'4b444ee18962f14180c21ef1c6dd3854eb7e70a0a04fc7b7cc20fe9ea3e81c58'}),
]);
// Registered Jan 2, 2027 (release-train final-verification drive,
// fourth stall in the same family): with the studio read-back green,
// controller 53287336880's schema leg failed at
// REVIEWED_MIGRATION_COUNCIL_RESERVATION_READBACK_FAILED.
// councilReservationQuery pins body sha256 8c3dc13e... for
// public.reserve_paid_inference_v1 -- the body written by reviewed
// migration 20261207112200, which is ledger-recorded with that exact
// CREATE OR REPLACE statement. Production's live body hashes to
// 54cbb25d..., the earlier 20260915221500 body: the December
// replacement was reverted out-of-ledger (every other clause --
// prosecdef, service_role-only execute, search_path="" -- still
// matches). No migration after 20261207112200 touches the function
// and a clean replay ends at the pinned body. This migration
// re-applies the exact reviewed 20261207112200 file. No pin
// changes. Highest version in the reviewed set; appended last.
const councilReservationBodyRestoreMigrations = Object.freeze([
  Object.freeze({version:'20270103140000',name:'restore_council_reserve_paid_inference_body',sha256:'d5f0304b22a257a069f511ad775430dd15691bf3759d4c46a6eef5eaa527ec09'}),
]);
// Registered Jan 2, 2027 (Preview sweep live probe): a rolled-back probe
// proved any production UPDATE touching the profiles role/name/email/
// tenant columns raises 42703 -- communication_email_sync_user_trigger()
// picks its provisioning key through
// case when tg_table_name = 'profiles' then new.id else new.user_id end,
// and PL/pgSQL resolves record fields when the statement is planned,
// before the CASE branch is chosen, so profiles rows (which have no
// user_id column) fail at the first PERFORM. The same function serves
// user_roles, partner_users and shop_staff, which are keyed by user_id.
// This migration branches on tg_table_name first, so a statement that
// can execute for a profiles row never names user_id; provisioning
// semantics are unchanged. Highest version in the reviewed set; the
// flat list appends it last.
const communicationEmailSyncProfilesKeyMigrations = Object.freeze([
  Object.freeze({version:'20270103150000',name:'fix_communication_email_sync_profiles_user_id',sha256:'d1af2a975d1a619540971b0f9108b19350ee091a57033fca13ce80fac26a3f47'}),
]);
// Registered Jan 2, 2027 (release-unblock repair): the own-engine error
// rename for approve_studio_task_atomic_v1 was first carried by editing
// the applied migration 20261204112000 in place (004e92272) and
// refreshing its fingerprint in the PARIS gate (df568553c). A clean
// replay then installed body 0bc42ffb... while production still runs
// the pinned body e134f43d..., so the gate's baseline readback failed
// and the release director held every surface. The Dec 4 file is
// restored byte-identical (fingerprint back to 3047a8e5... in the
// gate) and the rename travels as successor 20270103160000, enrolled
// here as the final PARIS phase (the gate's own-engine profile pins
// the renamed body). Highest version in the reviewed set; the flat
// list appends it last.
const approvalProviderErrorOwnEngineMigrations = Object.freeze([parisOwnEngineMigration]);
// Registered Jan 2, 2027 (release-unblock repair): production's live body
// of public.can_edit_digital_workbook (md5 47807f6e...) matches none of
// the three reviewed generations in parisWorkbookEditDigest. It is a
// direct-apply artifact delegating to rpc_private.workbook_program_access
// that drops the course_enrollments enrollment proof 20261230134500
// deliberately added (the Dec 30, 2026 J-01 repair), so the final
// verification's HVAC instructor readback failed and the schema leg held
// the release. This successor re-creates the function from the exact
// reviewed 20261230134500 text (the pin the digest already selects), so
// no digest change is needed. Highest version in the reviewed set; the
// flat list appends it last.
const workbookEditAccessCanonicalMigrations = Object.freeze([
  Object.freeze({version:'20270103170000',name:'restore_canonical_workbook_edit_access',sha256:'bf56f8be8f9d5c9b87d39314bee1ad98acb62311a0674927196c2f7e2b57fb0e'}),
]);

export const reviewedMigrations = Object.freeze([
  { version: '20261012045610', name: 'canonical_application_duplicates', sha256: 'd10ef645638fbcfbd2cb3bb2b8bab98d28baf3d282815504cb46fe7b72c97351' },
  { version: '20261129081500', name: 'reconcile_barber_catalog_total_cost', sha256: 'dd32d26e2ca3204808b1c0a6b54fe1bdf2fef84432c4595dc67aee441a9154ac' },
  { version: '20261129131432', name: 'isolate_website_published_snapshots', sha256: '5a9a9d5d7afa4d9de710f91d29c1e234d80e05098d1cdc50a95a25dae54ead77' },
  { version: '20261202150000', name: 'inquiries_allow_program_and_website_types', sha256: '3cd7d74582002b478e603d97e61ab9b16204bc993856fe28b23808c6d2558128' },
  { version: '20261202150100', name: 'dashboard_requirement_scoping_repair', sha256: '51509965d2164d0c00bec2b89317bf5f5e8895fb0038e669aeb8408851bb1dd6' },
  { version: '20261203120000', name: 'interoffice_sms_alerts_from_preferences_with_content', sha256: 'a56ae2c8b42d7fb2f790365668fa5d3f4d62bbe5e37d6adfa34544692a117845' },
  { version: '20261203120947', name: 'retire_unrelated_beauty_enrollment_paperwork', sha256: '6c6d01ffb8b56d166bfc034e17e50e918337b1aafaf5a86ede2a169827beabf1' },
  ...parisReviewedMigrations,
  { version: '20261206010000', name: 'project_linked_enrollment_to_crm', sha256: 'd4230f5684bd931954e1cfc5bda2e894c22232bda8a7023de3180381e4563f55' },
  ...storeReviewedMigrations,
  holderMouProjectionMigration,
  holderMouReceiptMigration,
  documentPolicyMigration,
  councilReservationMigration,
  ...studioReviewMigrations,
  recoveryDispositionMigration,
  orientationReconcileMigration,
  enrollmentRequirementsMigration,
  enrollmentRequirementsSyncMigration,
  barberWorkbookSectionMigration,
  hvacLearningPathSeedMigration,
  interofficeAlertsMigration,
  enrollmentRequirementsConvergenceMigration,
  videoClaimInspectionMigration,
  hostShopOrientationMigration,
  workbookSelfCheckMigration,
  workbookSelfCheckValidation,
  applicationSnagsMigration,
  hvacInstructorReadMigration,
  hvacWrittenMigration,
  adminStudentProgressMigration,
  capstoneRecoveryMigration,
  icbpEmptyMediaMigration,
  terminalClaimMigration,
  holderProgramCourseReadMigration,
  cnaCdlWiringMigration,
  ...storeGuestRefundMigrations,
  qaSubmissionGuardMigration,
  ...storeCheckout20261213Migrations,
  executionMigration,
  programOutboxMigration,
  externalTrainingMigration,
  microcourseQuickBooksActivationMigration,
  tradeTuitionMigration,
  Object.freeze({version:'20261214014700',name:'employee_pay_rate_receipt',sha256:'59a9570141038cc9a7b4af53e5d33ec9156f6aa75254f5179e0a653ea456d5c6'}),
  Object.freeze({version:'20261214051500',name:'host_shop_staff_review',sha256:'2cfe7c77dd52e9cc9124d081c98df35df1eb35adec44d7e298137a30d435e978'}),
  Object.freeze({version:'20261214051600',name:'host_shop_approval_authority',sha256:'16bc4e15607e5c0725f273b03846e045970856ed0b8018e61fa534cad519a286'}),
  Object.freeze({version:'20261214122000',name:'workbook_editor_release',sha256:'81ff5fa51ce909fa69e1d16915d42e44f98b7e4a39a5748a693cecbbf78205b5'}),
  Object.freeze({version:'20261214122208',name:'silent_applications_inbox_copy',sha256:'fb3539d4be967693fb99014a4d7f3cec23cf0f355974789313e4aa6cb64746ed'}),
  restrictedSourceAdminGrantMigration,
  ...foldMigrations,
  // Registered Dec 24, 2026 (P1 ledger reconciliation): the Dec 20 full-payment
  // checkout + PARIS repair-phase batch. These migrations were applied to
  // production Dec 24 (~10:07 UTC, Management API, version order, ledger rows
  // inserted) after the preflight schema audit proved the code live and the
  // schema missing; registering them here makes the reviewed set complete so
  // the sanctioned apply path no longer treats the batch as invisible. They
  // carry the highest versions in the reviewed set, so the flat list appends
  // them last (the ordering contract requires version order).
  ...dec20CheckoutRepairMigrations,
  ...dec24GateTrainEarlyMigrations,
  ...dec24SupersonicRepairMigrations,
  ...dec24GateTrainLateMigrations,
  ...invictaExecutionMigrations,
  ...parisLeaseHeartbeatMigrations,
  ...invictaPluginTrialsMigrations,
  authNullTokenRepairMigration,
  ...studioDrainSelectionMigrations,
  ...invictaInspectionLeaseReclaimMigrations,
  authFiniteBanRepairMigration,
  ...parisRepairPriorityMigrations,
  ...parisInProcessRunsMigrations,
  invictaCandidateReceiptUpgrade,
  Object.freeze({version:'20261226151000',name:'paris_atomic_core_dispatch',sha256:'d5974cb5328f2e85efc6e743bf655708dd5a54e7bbb0f2b293ce2b51e7502b77'}),
  Object.freeze({version:'20261226170000',name:'paris_priority_redrive_guard',sha256:'da8d070a75fe68653be589075e2bc488e3cd597d59bb0925ea7cdca561338e2f'}),
  Object.freeze({version:'20261226190000',name:'paris_no_attempt_ceiling',sha256:'e91ead02bd4261cab7b633c5f004e38c575f5896d2763490fd63ca864cda8d51'}),
  Object.freeze({version:'20261226193000',name:'paris_queue_detector',sha256:'f3f32c1358f3d5fff7d935edfbb76ce66863e33653d80692314c1d6ff67d70da'}),
  ...crewWakeDrainTimeoutMigrations,
  ...hoursRecomputeOnApprovalMigrations,
  ...partnersPublicReadPolicyRolesMigrations,
  ...publicReadPolicyRolesSweepMigrations,
  ...invictaPlatformJobsMigrations,
  ...parisRepairEventsMigrations,
  ...hostShopSubscriptionEradicationMigrations,
  ...invictaFaultRefundsWorkPurseMigrations,
  ...agentQueueDrainInhouseCarrierMigrations,
  ...hvacWorkbookCourseVersionContinuityMigrations,
  ...invictaWeeklyReplenishMigrations,
  ...invictaFailureFaultParityMigrations,
  ...invictaWorkCreditPacksMigrations,
  ...recordCourseLessonsProductionDefinitionMigrations,
  ...recordLessonProgressProductionDefinitionMigrations,
  ...recordStoreTablesProductionDefinitionMigrations,
  ...recordCanAccessLessonFunctionMigrations,
  ...invictaPlatformBlankDeliveryFaultMigrations,
  ...invictaPlatformPhantomAssetFaultMigrations,
  ...invictaPlatformImageAssetsMigrations,
  ...invictaPlatformSplitReceiptPhasesMigrations,
  ...parisRepairDuplicateLinkMigrations,
  ...invictaUsageTierAndInternalUsageMigrations,
  ...parisDissentReengagementGuardMigrations,
  ...parisGuardProofDiagnosticsMigrations,
  ...stripeWebhookRetirementMigrations,
  ...prestigeCosmetologyStoreProductMigrations,
  ...learnerVideoAccessProgramEnrollmentMigrations,
  ...wrongDenyEnrolledReadMigrations,
  ...wrongDenyHvacWorkbookMigrations,
  ...wrongDenyHolderLessonMigrations,
  ...canAccessCourseLessonRevokedRestoreMigrations,
  ...wrongDenyEnrolledReadCorrectionMigrations,
  ...wrongDenyCoursePacingIndirectionMigrations,
  ...invictaGeneralJobStagingTableMigrations,
  ...invictaGeneralCorrectionLoopMigrations,
  ...executionControlsMigrations,
  ...invictaConvergenceExhaustionFaultMigrations,
  ...courseVideoSchedulerCleanAdminMigrations,
  ...invictaGeneralReceiptPhasesPreviewMigrations,
  ...workbookEditAccessCourseEnrollmentsMigrations,
  ...courseBuilderGenerationResumeMigrations,
  ...chwCourseAndTitleMigrations,
  ...publishCommunityHealthWorkerMigrations,
  ...partnerUploadTokenMigrations,
  ...stripeSchemaDropMigrations,
  ...partnerDocumentCompletionExpirationMigrations,
  ...lessonWalkEnrollmentGuardMigrations,
  ...stripeIdentifierRenameMigrations,
  ...indeedJobPostingsMigrations,
  ...parisInprocessValidationEvidenceMigrations,
  ...websiteSaveUnpublishSnapshotMigrations,
  ...unifiedTeamRegistryMigrations,
  ...parisPersonaSplitMigrations,
  ...agentPermissionMapMigrations,
  ...holderMouProjectionResidualRetirementMigrations,
  ...hvacServiceCallPolicyCanonicalMigrations,
  ...studioReviewResidualIndexDropMigrations,
  ...councilReservationBodyRestoreMigrations,
  ...communicationEmailSyncProfilesKeyMigrations,
  ...approvalProviderErrorOwnEngineMigrations,
  ...workbookEditAccessCanonicalMigrations,
]);
export const hvacWrittenQuery = `select (
  select count(*)=3 from (values
    ('rpc_private.guard_hvac_case_evidence()','b6752da2de2968ef4ce35b5cde1a4105'),
    ('rpc_private.hvac_case_enrolled(uuid,uuid)','94b3eb1267e21c680c1aa2de08a132cf'),
    ('public.hvac_workbook_attempts(uuid,text,jsonb)','6a92fdb70229e887e03e53794a23b2b5')
  ) as approved(signature,digest) join pg_proc p on p.oid=to_regprocedure(approved.signature)
  where md5(p.prosrc)=approved.digest and not p.prosecdef
    and not has_function_privilege('anon',p.oid,'execute')
    and not has_function_privilege('authenticated',p.oid,'execute')
    and (p.prorettype='trigger'::regtype or has_function_privilege('service_role',p.oid,'execute'))
) and (
  select count(*)=2 from pg_trigger t
  where not t.tgisinternal and t.tgenabled in ('O','A')
    and t.tgfoid=to_regprocedure('rpc_private.guard_hvac_case_evidence()')
    and ((t.tgrelid='public.course_practical_submissions'::regclass and t.tgname='guard_hvac_case')
       or (t.tgrelid='public.course_practical_reviews'::regclass and t.tgname='guard_hvac_review'))
) and (
  select count(*)=5 from pg_policy pol join pg_class c on pol.polrelid=c.oid
  where c.relrowsecurity and not pol.polpermissive
    and ((pol.polrelid='public.course_practical_submissions'::regclass
         and pol.polname in ('hvac_case_insert','hvac_case_update','hvac_case_read'))
       or (pol.polrelid='public.course_practical_reviews'::regclass
         and pol.polname in ('hvac_case_review_insert','hvac_case_review_read')))
) and not exists (
  select 1 from unnest(array['anon','authenticated']) as r(role_name)
  where has_table_privilege(r.role_name,'public.course_practical_reviews','INSERT,UPDATE,DELETE')
    or has_table_privilege(r.role_name,'public.course_practical_submissions','DELETE')
) and exists (
  select 1 from pg_attribute a
  where a.attrelid='public.course_practical_reviews'::regclass and a.attname='hvac_observation'
    and a.atttypid='jsonb'::regtype and not a.attnotnull and not a.atthasdef and not a.attisdropped
    and has_column_privilege('service_role',a.attrelid,a.attnum,'INSERT')
    and has_column_privilege('service_role',a.attrelid,a.attnum,'SELECT')
    and not has_column_privilege('anon',a.attrelid,a.attnum,'INSERT,UPDATE')
    and not has_column_privilege('authenticated',a.attrelid,a.attnum,'INSERT,UPDATE')
) and exists (
  select 1 from pg_policy p join pg_class c on c.oid=p.polrelid
  where c.oid='public.interaction_progress'::regclass and c.relrowsecurity
    and p.polname='hvac_service_call_private' and not p.polpermissive and p.polcmd='r'
    and p.polroles=array[0]::oid[] and md5(pg_get_expr(p.polqual,p.polrelid))='e7292d1bc5aa906ec1f631f2ca1be183'
) and exists (
  select 1 from pg_proc p where p.oid=to_regprocedure('public.hvac_service_call_owner()')
    and not p.prosecdef and md5(p.prosrc)='bce4099269d4a7d530ac127de92bab9f'
    and has_function_privilege('authenticated',p.oid,'EXECUTE')
    and not has_function_privilege('anon',p.oid,'EXECUTE')
) and exists (
  select 1 from pg_proc p where p.oid=to_regprocedure('rpc_private.assigned_educator_lesson_for_user_read(uuid,uuid)')
    and p.prosecdef and md5(p.prosrc)='7807b8af38fdf4e222ee616372aa219e'
    and has_function_privilege('authenticated',p.oid,'EXECUTE')
    and has_function_privilege('service_role',p.oid,'EXECUTE')
    and not has_function_privilege('anon',p.oid,'EXECUTE')
) as hvac_written_ready`;
export const hvacInstructorPrerequisitesQuery = `select count(*)=1 and count(*) filter (
  where version='2.0' and current_version='2.0'
    and document_hash='d969dfd31f8f9ddd4de610ecd2e3e559113eb6446558fae35e45936964a4a926'
  )=1 as hvac_instructor_publication_ready
  from public.agreement_versions where agreement_type::text='instructor_curriculum_ip' and is_current`;
// can_edit_digital_workbook's reviewed body is the Dec-30 successor
// form: migration 20261230134500 (workbook_edit_access_course_
// enrollments, enrolled above in
// workbookEditAccessCourseEnrollmentsMigrations) superseded the
// Dec-29 body of 20261229191000 (wrong_deny_hvac_workbook_program_
// enrollments) in production, carrying that body character-
// identical and adding one enrollment proof for every workbook —
// an active/completed, unrevoked course_enrollments row in a
// published, active course of the workbook's own program — beside
// the existing program_enrollments branches, the HVAC course-
// version gate (hvac-epa608-guided-practice ->
// epa608-replacement-20261019, hvac-technician-workbook-v2 ->
// hvac-v2-20261224) and the purchase-access path. The pin below is
// that successor body's md5, read back from production; the Dec-29
// body (49c88a2b05b3830b10be9116e801477f), the Dec-28 body
// (189d44282ae0ffdbf5976a4ce0bc090c) and the Dec-10 body must now
// FAIL this readback. This const is the newest-generation contract;
// the final-verification call site instead verifies the installed
// history's own generation via hvacInstructorReadQueryFor(history)
// (parisWorkbookEditDigest), so an intermediate history is read back
// against the body its own migrations installed.
export const hvacInstructorReadQuery = `select exists (
  select 1 from pg_proc p
  where p.oid=to_regprocedure('rpc_private.assigned_educator_course_read(uuid)')
    and not p.prosecdef and md5(p.prosrc)='cbb6ef6d1969b1bc6dd66498771c82f1'
    and has_function_privilege('authenticated',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute')
) and exists (
  select 1 from pg_proc p
  where p.oid=to_regprocedure('public.can_edit_digital_workbook(uuid)')
    and not p.prosecdef and md5(p.prosrc)='31d6bda7e3ab1617a971f9c18309fac9'
    and has_function_privilege('authenticated',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute')
) and not exists (
  select 1 from unnest(array['agreement_type','version','current_version','is_current','document_hash']) as fields(col)
  where not has_column_privilege('authenticated','public.agreement_versions',fields.col,'select')
) as hvac_instructor_read_ready`;
// Compare both PostgreSQL-deparsed predicates: a matching policy name alone
// does not establish that reads and writes exclude the reserved object prefix.
export const documentPolicyQuery = `select exists (
  select 1 from pg_catalog.pg_policies p
  join pg_catalog.pg_class c on c.oid=to_regclass('storage.objects') and c.relrowsecurity
  where p.schemaname='storage' and p.tablename='objects' and p.policyname='paris_chat_documents_server_only'
    and p.cmd='ALL' and p.permissive='RESTRICTIVE' and p.roles=array['anon','authenticated']::name[]
    and p.qual=$policy$((bucket_id <> 'documents'::text) OR (split_part(name, '/'::text, 1) <> 'paris-chat-documents'::text))$policy$
    and p.with_check=p.qual
) as paris_document_policy_ready`;
const filename = item => `${item.version}_${item.name}.sql`;
const digest = value => createHash('sha256').update(value).digest('hex');
// save_website_builder_site has two generations. The pin below is
// the founding body (20261129131432) — the website-published-snapshot
// test installs exactly that migration and reads these pins back.
// Production's body was replaced outside the reviewed path by a body
// that also deletes the site's website_publications snapshot on an
// unpublish save; migration 20261231130000 adopts that live body into
// the reviewed set, and websiteSaveBodyDigest below selects the pin
// by installed history, like the other multi-generation contracts.
export const reviewedFunctionBodies = Object.freeze({"commit_website_builder_draft": "afc4366ca756f6fa1684c44672280bc781e2944ccab432d64b01ed2a5f27564a", "guard_website_publication_cutover": "a4eace3e2e00d9495eb3aa24df75a615215d9d485f91c9f520d6c2596cd01adb", "save_website_builder_site": "8f0d5e35734c02b4804dca1eefa7fc4bbb6af5ecdb05416094f97b9439755950"});

// The two save_website_builder_site generations, keyed on the
// successor's presence like parisExecutionGuardDigest: a history
// ending at the founding migration reads back against the founding
// body; a history carrying 20261231130000 (which installs the live
// body verbatim) reads back against it. Unknown bodies still fail.
export function websiteSaveBodyDigest(history) {
  if (history.some(row=>row.version==='20261231130000'))
    return 'c2080d768a856445bfb0a9161b8be96a632037426f6a0ed2340f9828fb06d6d3';
  return '8f0d5e35734c02b4804dca1eefa7fc4bbb6af5ecdb05416094f97b9439755950';
}
export function stateQueryFor(history) {
  return stateQuery.replace(
    `'${reviewedFunctionBodies.save_website_builder_site}'`,
    `'${websiteSaveBodyDigest(history)}'`);
}
const historyQuery = 'select version,name from supabase_migrations.schema_migrations order by version';
export const workbookSelfCheckQuery = `select exists (
    select 1 from pg_constraint
    where conrelid=to_regclass('public.digital_workbook_responses')
      and conname='digital_workbook_responses_answers_check' and contype='c' and convalidated
      and position('selfCheck' in pg_get_constraintdef(oid))>0
  ) and exists (
    select 1 from pg_trigger t join pg_proc p on p.oid=t.tgfoid
    where t.tgrelid=to_regclass('public.digital_workbook_responses')
      and t.tgname='guard_bookkeeping_workbook_self_check' and not t.tgisinternal
      and t.tgenabled='O' and t.tgtype=23 and t.tgnargs=0 and t.tgqual is not null
      and array(select unnest(t.tgattr) order by 1)=array(
        select attnum from pg_attribute where attrelid=t.tgrelid
          and attname in ('section_id','answers') and not attisdropped order by attnum
      )
      and p.oid=to_regprocedure('rpc_private.guard_bookkeeping_workbook_self_check()')
      and not p.prosecdef
      and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='215bf5b668946c31bdbdcbd823462ef8e5363ad0b28bd852872c60dccae3ec1e'
  ) as workbook_self_check_ready`;
export const stateQuery = `select jsonb_build_object(
  'publication_table',to_regclass('public.website_publications') is not null,
  'save_function',to_regprocedure('public.save_website_builder_site(uuid,uuid,timestamptz,text,text,jsonb,boolean,text)') is not null,
  'publication_rls',(select relrowsecurity from pg_class where oid=to_regclass('public.website_publications')),
  'publication_client_access',case when to_regclass('public.website_publications') is null then null else
    has_table_privilege('anon','public.website_publications','SELECT,INSERT,UPDATE,DELETE') or
    has_table_privilege('authenticated','public.website_publications','SELECT,INSERT,UPDATE,DELETE') end,
  'rpc_client_access',case when to_regprocedure('public.save_website_builder_site(uuid,uuid,timestamptz,text,text,jsonb,boolean,text)') is null then null else
    has_function_privilege('anon','public.save_website_builder_site(uuid,uuid,timestamptz,text,text,jsonb,boolean,text)','EXECUTE') or
    has_function_privilege('authenticated','public.save_website_builder_site(uuid,uuid,timestamptz,text,text,jsonb,boolean,text)','EXECUTE') end,
  'rpc_security_invoker',(select not p.prosecdef from pg_proc p where oid=to_regprocedure('public.save_website_builder_site(uuid,uuid,timestamptz,text,text,jsonb,boolean,text)')),
  'publication_cutover_guard',(select count(*)=2 from pg_trigger where tgrelid='public.user_websites'::regclass and not tgisinternal and tgenabled='O' and tgfoid=to_regprocedure('public.guard_website_publication_cutover()') and tgname in ('guard_website_publication_insert','guard_website_publication_update')) and not exists(select 1 from pg_trigger where tgrelid='public.user_websites'::regclass and not tgisinternal and tgname in ('capture_website_publication_insert','capture_website_publication_update')),
  'publication_functions_match',(select encode(sha256(convert_to(prosrc,'UTF8')),'hex')='${reviewedFunctionBodies.guard_website_publication_cutover}' from pg_proc where oid=to_regprocedure('public.guard_website_publication_cutover()')) and (select encode(sha256(convert_to(prosrc,'UTF8')),'hex')='${reviewedFunctionBodies.save_website_builder_site}' from pg_proc where oid=to_regprocedure('public.save_website_builder_site(uuid,uuid,timestamptz,text,text,jsonb,boolean,text)')),
  'draft_generation_function_match',(select encode(sha256(convert_to(prosrc,'UTF8')),'hex')='${reviewedFunctionBodies.commit_website_builder_draft}' from pg_proc where oid=to_regprocedure('public.commit_website_builder_draft(uuid,uuid,uuid,timestamptz,text,text,jsonb,text,text,boolean)')),
  'revision_actor_required',(select is_nullable='NO' from information_schema.columns where table_schema='public' and table_name='website_revisions' and column_name='user_id'),
  'barber_discrepancy',(select count(*) from public.programs where id='5ff21fcb-1968-41fd-99d3-37d69a31bd5c' and slug='barber-apprenticeship'
    and price=4980 and tuition=4980 and total_cost=0 and is_free=false and published=true and is_active=true)
) as reviewed_release_state`;
export const learnerPaperworkQuery = `select jsonb_build_object(
  'learner_document_guard_enabled',exists (
    select 1 from pg_trigger where tgrelid=to_regclass('public.enrollment_requirements')
      and not tgisinternal and tgenabled='O'
      and tgfoid=to_regprocedure('public.retire_unrelated_learner_enrollment_document()')
      and tgname='retire_unrelated_learner_enrollment_document'
      and tgtype=23 and tgnargs=0 and tgqual is null
      and ARRAY(select unnest(tgattr) order by 1)=ARRAY(
        select attnum from pg_attribute where attrelid=to_regclass('public.enrollment_requirements')
          and attname in ('enrollment_id','requirement_type','status') and not attisdropped order by attnum
      )
  ),
  'learner_document_guard_matches',(
    select encode(sha256(convert_to(prosrc,'UTF8')),'hex')='40c9eca9a3f79a82304a529e875af4d406f98805ccf3886aebb299e1a910549c'
    from pg_proc where oid=to_regprocedure('public.retire_unrelated_learner_enrollment_document()')
  ),
  'learner_document_classifier_matches',(
    select encode(sha256(convert_to(prosrc,'UTF8')),'hex')='0f3d1c809d1b07ee2c4ad31d482ce10d4cdc03fcfdde473d230e2923b1097e19'
    from pg_proc where oid=to_regprocedure('public.is_unrelated_learner_enrollment_document(text,text)')
  ),
  'learner_document_verifier_matches',(
    select encode(sha256(convert_to(prosrc,'UTF8')),'hex')='8bb71a54ccde1bd1a0ded77a0042aa7a9911082d9cbd2cd68c29116c3b696960'
    from pg_proc where oid=to_regprocedure('public.verify_enrollment_complete_internal(uuid)')
  )
) as learner_paperwork_state`;
// The ledger alone cannot establish which events reach the CRM projection.
export const enrollmentCrmProjectionQuery = `select count(*)=3
  and exists (
    select 1 from pg_catalog.pg_policies p
    join pg_catalog.pg_class c on c.oid=to_regclass('public.applications') and c.relrowsecurity
    where p.schemaname='public' and p.tablename='applications' and p.policyname='public_insert'
      and p.cmd='INSERT' and p.permissive='PERMISSIVE'
      and p.roles=array['anon','authenticated']::name[]
      and encode(sha256(convert_to(p.with_check, 'UTF8')), 'hex')='a93f1f1afa5dcf0cb4cc89c2ee11c0c8c510a356c5b1aa18901021f21a8f9fc3'
  )
  and not exists (
    select 1 from pg_catalog.pg_policies p
    where p.schemaname='public' and p.tablename='applications' and p.permissive='PERMISSIVE'
      and p.cmd in ('ALL','INSERT') and p.roles && array['public','anon','authenticated']::name[]
      and p.policyname not in ('public_insert','admin_all')
  )
  and exists (
    select 1 from pg_catalog.pg_proc helper
    where helper.oid=to_regprocedure('public.verified_admissions_crm_enrollment(uuid)')
      and not helper.prosecdef and helper.provolatile='s'
      and helper.proconfig=array['search_path=pg_catalog']
      and not has_function_privilege('anon',helper.oid,'execute')
      and not has_function_privilege('authenticated',helper.oid,'execute')
      and encode(sha256(convert_to(helper.prosrc,'UTF8')),'hex')='a20d75c4cd9ba859bf5a94c093d3ab74e525388667c4113cde6e8a8233ac385b'
  )
  and exists (
    select 1 from pg_catalog.pg_index i
    where i.indexrelid=to_regclass('public.crm_leads_normalized_email_uidx')
      and i.indrelid=to_regclass('public.crm_leads') and i.indisunique and i.indisvalid and i.indisready
      and i.indnkeyatts=1 and pg_get_expr(i.indexprs,i.indrelid)='lower(btrim(email))'
      and pg_get_expr(i.indpred,i.indrelid)='(NULLIF(btrim(email), ''''::text) IS NOT NULL)'
  )
  and exists (
    select 1 from pg_catalog.pg_index i
    join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=i.indkey[0]
    where i.indrelid=to_regclass('public.applications') and a.attname='enrollment_id'
      and i.indisvalid and i.indisready and i.indpred is null
  ) as enrollment_crm_projection_ready
from (values
  ('public.crm_leads', 'project_linked_enrollment_before_lead_write', 'public.project_linked_enrollment_before_lead_write()', 23, null,
   array['application_id','email','enrollment_id','profile_id','program_slug','stage','status'], '63a4b2a3eb98677e44187b9a76f8668afcf7f86efc55634f20674937f37ad8c6'),
  ('public.applications', 'project_linked_enrollment_after_application_write', 'public.refresh_linked_enrollment_crm()', 21,
   $when$(new.enrollment_id IS NOT NULL AND (new.status = ANY (ARRAY['approved'::text, 'enrolled'::text])) OR new.duplicate_of_application_id IS NOT NULL AND new.enrollment_id IS NULL)$when$,
   array['duplicate_of_application_id','email','enrollment_id','program_id','program_slug','revoked_at','status','user_id'], 'ffa3844e52e9f39d1caf48684b2373990100b82667a77482539bebec6e58e86f'),
  ('public.program_enrollments', 'project_linked_enrollment_after_enrollment_write', 'public.refresh_linked_enrollment_crm()', 17,
   '(old.user_id IS DISTINCT FROM new.user_id OR old.student_id IS DISTINCT FROM new.student_id'
   || ' OR old.program_id IS DISTINCT FROM new.program_id OR old.program_slug IS DISTINCT FROM new.program_slug'
   || ' OR old.status IS DISTINCT FROM new.status OR old.enrollment_state IS DISTINCT FROM new.enrollment_state'
   || ' OR old.revoked_at IS DISTINCT FROM new.revoked_at OR old.cancelled_at IS DISTINCT FROM new.cancelled_at)',
   array['cancelled_at','enrollment_state','program_id','program_slug','revoked_at','status','student_id','user_id'], 'ffa3844e52e9f39d1caf48684b2373990100b82667a77482539bebec6e58e86f')
) as expected(relation, trigger_name, routine, trigger_type, when_predicate, columns, body_digest)
join pg_catalog.pg_trigger t on t.tgrelid=to_regclass(expected.relation) and t.tgname=expected.trigger_name
join pg_catalog.pg_proc p on p.oid=t.tgfoid and p.oid=to_regprocedure(expected.routine)
where not t.tgisinternal and t.tgenabled='O' and t.tgtype=expected.trigger_type and t.tgnargs=0
  and substring(pg_catalog.pg_get_triggerdef(t.oid, true) from ' WHEN (.*) EXECUTE FUNCTION ')
      is not distinct from expected.when_predicate
  and (select array_agg(a.attname::text order by a.attname) from pg_catalog.pg_attribute a
       where a.attrelid=t.tgrelid and a.attnum=any(t.tgattr))=expected.columns
  and p.prosecdef and p.proconfig=array['search_path=pg_catalog']
  and not has_function_privilege('anon',p.oid,'execute')
  and not has_function_privilege('authenticated',p.oid,'execute')
  and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_digest`;
// The store readback runs as six single-key queries: the combined
// jsonb_build_object query is rejected by the Management API with an
// HTTP 400 the SQL editor does not reproduce, so each key is read on
// its own with the identical expression. requireStoreSchema semantics
// are unchanged — every key must still read back true.
const storeExternalTrainingCheck = `(
    select count(distinct t.tgrelid)=5 and bool_and(t.tgenabled in ('O','A') and t.tgtype=23)
    from pg_trigger t join pg_proc p on p.oid=t.tgfoid
    where t.tgname='guard_external_training_source' and not t.tgisinternal
      and t.tgrelid in ('public.program_external_courses'::regclass,'public.external_modules'::regclass,
        'public.external_course_access'::regclass,'public.external_partner_modules'::regclass,
        'public.external_course_completions'::regclass)
      and p.oid=to_regprocedure('public.guard_external_training_source()') and not p.prosecdef
      and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='53c724b4590c692fb8f26b382fe4a2fafcd7aabdc01eae80adf5985e2141a865'
  ) and exists (
    select 1 from pg_proc p where p.oid=to_regprocedure('public.restricted_training_source(jsonb)')
      and not p.prosecdef and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='a51851461b9479bc924b5bd5d3db3c8377b7a29ea5d571462f8fb789e5b5716c'
  ) and not exists (
    select 1 from public.program_external_courses c where c.is_active and public.restricted_training_source(to_jsonb(c))
  )`;
const storeProgramOutboxCheck = `exists (
    select 1 from pg_trigger t join pg_proc p on p.oid=t.tgfoid
    where t.tgrelid=to_regclass('public.billing_invoices') and t.tgname='queue_confirmed_program_payment'
      and t.tgenabled in ('O','A') and t.tgtype=21 and not t.tgisinternal
      and p.oid=to_regprocedure('public.queue_confirmed_program_payment()') and not p.prosecdef
      and not has_function_privilege('anon',p.oid,'execute')
      and not has_function_privilege('authenticated',p.oid,'execute')
      and has_table_privilege('service_role','public.billing_fulfillment_jobs','insert')
      and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='a3132bbf7db1d6a58b53a0113dae19419d501875b4c3a16865c78d7c6cbd5489')`;
const storeRpcContractsCheck = `(select count(*)=5 and bool_and(
      not p.prosecdef and has_function_privilege('service_role',p.oid,'execute')
      and not has_function_privilege('anon',p.oid,'execute')
      and not has_function_privilege('authenticated',p.oid,'execute')
      and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_hash)
    from (values
      ('public.settle_paid_implementation_order(uuid)','532d65796c55fe33987e4cb9bc66bdcbbbda6d9a5ccddd3a4d54c0dcc8c1aa65'),
      ('public.complete_paid_store_order(uuid,uuid)','8921da533a0781b4e0a0618be0c527d2ad0121ee6530b4700592bc2363aea128'),
      ('public.save_admin_store_product(uuid,text,text,text,text[],jsonb)','97a4becea01276833284b9ab2d6b5e6a1280fe948ea31781a9a8e606d441c793'),
      ('public.schedule_paid_store_subscription(uuid)','3606ad655e18e3fc3ca91323b2590ad5acd2610455d6243b051f5808f8932eac'),
      ('public.apply_platform_subscription(uuid,uuid,text,text,text,text,text,timestamptz,timestamptz,text[],text,text,text,boolean,text)','477a020d06eac0b3abc9176dbb154f2bf5d4da1b122d964612a4bc7abd5a4c14')
    ) expected(signature,body_hash) join pg_proc p on p.oid=to_regprocedure(expected.signature))`;
const storeReceiptAccessCheck = `exists (select 1 from pg_class c where c.oid=to_regclass('public.implementation_payment_receipts')
    and c.relkind='r' and c.relrowsecurity
    and has_table_privilege('service_role',c.oid,'select') and has_table_privilege('service_role',c.oid,'insert')
    and not has_table_privilege('anon',c.oid,'select,insert,update,delete')
    and not has_table_privilege('authenticated',c.oid,'select,insert,update,delete'))`;
const storeCatalogColumnsCheck = `(select count(*)=5 from (values
    ('public.billing_schedules','store_checkout_invoice_id','uuid'), ('public.store_prices','admin_tier_key','text'),
    ('public.store_prices','tier_name','text'), ('public.store_prices','tier_features','text[]'),
    ('public.store_products','features','text[]')
  ) expected(relation,column_name,column_type) join pg_attribute a on a.attrelid=to_regclass(expected.relation)
    and a.attname=expected.column_name and a.atttypid=to_regtype(expected.column_type) and not a.attisdropped)`;
const storeTierIdentityCheck = `exists (select 1 from pg_index i where i.indexrelid=to_regclass('public.store_prices_admin_product_tier')
    and i.indrelid=to_regclass('public.store_prices') and i.indisunique and i.indisvalid and i.indisready
    and i.indpred is null and i.indnkeyatts=2 and pg_get_indexdef(i.indexrelid,1,true)='product_id'
    and pg_get_indexdef(i.indexrelid,2,true)='admin_tier_key')`;
export const storeSchemaQueries = [
  ['external_training', `select (${storeExternalTrainingCheck}) as external_training`],
  ['program_outbox', `select (${storeProgramOutboxCheck}) as program_outbox`],
  ['rpc_contracts', `select (${storeRpcContractsCheck}) as rpc_contracts`],
  ['receipt_access', `select (${storeReceiptAccessCheck}) as receipt_access`],
  ['catalog_columns', `select (${storeCatalogColumnsCheck}) as catalog_columns`],
  ['tier_identity', `select (${storeTierIdentityCheck}) as tier_identity`],
];
export const storeSchemaQuery = `select jsonb_build_object(
  'external_training', ${storeExternalTrainingCheck},
  'program_outbox', ${storeProgramOutboxCheck},
  'rpc_contracts', ${storeRpcContractsCheck},
  'receipt_access', ${storeReceiptAccessCheck},
  'catalog_columns', ${storeCatalogColumnsCheck},
  'tier_identity', ${storeTierIdentityCheck}
) as store_release_state`;
export const councilReservationQuery = `select exists(select 1 from pg_proc p
  where p.oid=to_regprocedure('public.reserve_paid_inference_v1(text,uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,bigint)')
    and p.prosecdef
    and has_function_privilege('service_role',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute')
    and not has_function_privilege('authenticated',p.oid,'execute')
    and p.proconfig=array['search_path=""']
    and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='8c3dc13e3cde5ec834c0e84906783d41275cdf2a5107abd7d9b3abe3fbd896c2') as council_reservation_ready`;
const coverageQuery = `select count(*) as missing_publication_snapshots from public.user_websites w
  where w.is_published is true and not exists(select 1 from public.website_publications p where p.website_id=w.id)`;

// CLI output may contain credentials and historical SQL. Redact before classification,
// but emit only a fixed operation and category; redaction is not a data-loss prevention boundary.
const cliSecretEnvKeys = ['SUPABASE_DB_PASSWORD','SUPABASE_ACCESS_TOKEN','GH_TOKEN'];
export function redactCliDiagnosticText(text, env = {}) {
  let out = String(text ?? '').replace(/[\u0000-\u001F\u007F]/g,' ');
  for (const key of cliSecretEnvKeys) {
    const value = env[key];
    if (typeof value === 'string' && value.length) out = out.split(value).join('[REDACTED]');
  }
  return out
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi,'[REDACTED_URL]')
    .replace(/\bpassword\s*[:=]\s*\S+/gi,'password=[REDACTED]');
}
export function classifyCliFailure(text, result = {}) {
  const hay = String(text ?? '');
  if (result.error?.code === 'ETIMEDOUT' || result.signal) return 'TIMEOUT';
  if (/password authentication failed|wrong password|failed sasl auth|scram|28P01/i.test(hay)) return 'AUTH_FAILED';
  if (/ipv6 is not supported|network is unreachable|no route to host|connection refused|econnrefused|enetunreach|ehostunreach/i.test(hay)) return 'NETWORK_UNREACHABLE';
  if (/no such host|temporary failure in name resolution|name or service not known|eai_noname|enotfound/i.test(hay)) return 'DNS_FAILURE';
  if (/certificate|x509|tls handshake|ssl connection is required/i.test(hay)) return 'TLS_FAILURE';
  if (/remote migration versions not found|found local migration files to be inserted before the last migration/i.test(hay)) return 'HISTORY_MISMATCH';
  if (/lock timeout|55P03|could not obtain lock/i.test(hay)) return 'LOCK_TIMEOUT';
  if (/statement timeout|57014/i.test(hay)) return 'STATEMENT_TIMEOUT';
  if (/permission denied|must be owner|42501/i.test(hay)) return 'PERMISSION_DENIED';
  if (/already exists|42710|42P07|42723|23505/i.test(hay)) return 'ALREADY_EXISTS';
  if (/does not exist|42P01|42883|42703|42704|3F000/i.test(hay)) return 'MISSING_OBJECT';
  if (/syntax error|42601/i.test(hay)) return 'SQL_SYNTAX';
  if (/SQLSTATE [0-9A-Z]{5}|ERROR: /.test(hay)) return 'SQL_ERROR';
  if (/i\/o timeout|timed out|deadline exceeded|etimedout/i.test(hay)) return 'TIMEOUT';
  return 'OTHER';
}
export function formatCliFailure(args, result = {}, env = {}) {
  const command = args.slice(0,2).join('_') + (args.includes('--dry-run') ? '_dry_run' : '');
  const combined = [result.stdout,result.stderr,result.error?.message].filter(Boolean).join('\n');
  const redacted = redactCliDiagnosticText(combined, env);
  const failureClass = classifyCliFailure(redacted, result);
  return {
    tag: `REVIEWED_MIGRATION_CLI_FAILED:${command}:${failureClass}`,
    diagnostic: `REVIEWED_MIGRATION_CLI_DIAGNOSTIC:${command}:${failureClass}`,
  };
}
// Only these shapes may reach the log unmasked; anything else (including a
// hypothetically poisoned tag) degrades to REVIEWED_MIGRATION_FAILED.
export const reviewedErrorPattern = /^REVIEWED_MIGRATION_[A-Z_]+(?::[a-z_]+)?(?::[A-Z_]+)?$/;

export function validateReviewedIdentity(env, head) {
  // A dry run must never change historical migration bookkeeping.
  if (env.MIGRATION_CONFIRM === 'REPAIR_MISSING_581') throw Error('REVIEWED_MIGRATION_HISTORY_REPAIR_FORBIDDEN');
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== 'refs/heads/main' ||
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || '') ||
    env.EXPECTED_MIGRATION_SHA !== head ||
    env.SUPABASE_PROJECT_REF !== productionProject || !env.GH_TOKEN?.trim() ||
    !env.SUPABASE_ACCESS_TOKEN?.trim() || !env.SUPABASE_DB_PASSWORD?.trim()) {
    throw Error('REVIEWED_MIGRATION_IDENTITY_REQUIRED');
  }
  if (env.APPLY_REVIEWED_MIGRATIONS === 'true' && env.MIGRATION_CONFIRM !== 'APPLY_PRODUCTION') {
    throw Error('REVIEWED_MIGRATION_CONFIRM_REQUIRED');
  }
}
// Release window (owner ruling, Dec 27, 2026 — the same ruling the
// verify-trusted-source job in supabase-migrations.yml and the QA
// publication verify already honor): the director pins the newest
// completed-green build, which is essentially never the branch tip at
// dispatch, so GITHUB_SHA (the tip when the controller was dispatched)
// cannot be required to equal the pinned checkout. Until Dec 28 this
// validator demanded exactly that, so the production apply step threw
// REVIEWED_MIGRATION_IDENTITY_REQUIRED for every pinned release whose
// dispatch was followed by any landing (controller 52391413529, after
// its QA gate passed). The trust property is unchanged — the
// checked-out source must be immutable main history — and is proven
// the same way the sibling checks prove it: the pinned head must be
// an ancestor of (or identical to) the live main tip, read fresh from
// the API. Anything else fails exactly as before.
export async function verifyPinnedSourceTrusted({ env, head }) {
  const headers = { Authorization: 'Bearer ' + env.GH_TOKEN, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  try {
    const refResponse = await fetch(`https://api.github.com/repos/${repository}/git/ref/heads/main`, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!refResponse.ok) throw Error('REVIEWED_MIGRATION_IDENTITY_REQUIRED');
    const liveMainSha = (await refResponse.json())?.object?.sha;
    if (liveMainSha === head) return;
    if (!/^[a-f0-9]{40}$/.test(liveMainSha || '')) throw Error('REVIEWED_MIGRATION_IDENTITY_REQUIRED');
    const cmpResponse = await fetch(`https://api.github.com/repos/${repository}/compare/${head}...${liveMainSha}`, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!cmpResponse.ok) throw Error('REVIEWED_MIGRATION_IDENTITY_REQUIRED');
    const status = (await cmpResponse.json())?.status;
    if (status !== 'ahead' && status !== 'identical') throw Error('REVIEWED_MIGRATION_IDENTITY_REQUIRED');
  } catch (error) {
    if (error?.message === 'REVIEWED_MIGRATION_IDENTITY_REQUIRED') throw error;
    throw Error('REVIEWED_MIGRATION_IDENTITY_REQUIRED');
  }
}
export function reviewedPending(history) {
  if (!Array.isArray(history) || history.some(item => !/^\d{14,17}$/.test(item.version || '') || typeof item.name !== 'string')) {
    throw Error('REVIEWED_MIGRATION_HISTORY_INVALID');
  }
  const byVersion = new Map(history.map(item => [item.version,item]));
  if (byVersion.size !== history.length) throw Error('REVIEWED_MIGRATION_HISTORY_INVALID');
  for (const item of reviewedMigrations) {
    const existing = byVersion.get(item.version);
    if (existing && existing.name !== item.name) throw Error('REVIEWED_MIGRATION_VERSION_COLLISION');
    if (history.some(row => row.name === item.name && row.version !== item.version)) {
      throw Error('REVIEWED_MIGRATION_NONCANONICAL_VERSION');
    }
  }
  return reviewedMigrations.filter(item => !byVersion.has(item.version));
}
export function validateReviewedDryRun(output, pending) {
  const actual = [...new Set(String(output).match(/\b\d{14,17}_[a-zA-Z0-9_-]+\.sql\b/g) || [])].sort();
  const expected = pending.map(filename).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error('REVIEWED_MIGRATION_DRY_RUN_MISMATCH');
}
export function validateReviewedSchema(state, missingSnapshots) {
  if (!state || state.publication_table !== true || state.save_function !== true || state.publication_rls !== true ||
    state.publication_client_access !== false || state.rpc_client_access !== false || state.rpc_security_invoker !== true || state.revision_actor_required !== true || state.draft_generation_function_match !== true || state.publication_cutover_guard !== true || state.publication_functions_match !== true ||
    Number(state.barber_discrepancy) !== 0 || Number(missingSnapshots) !== 0) {
    throw Error('REVIEWED_MIGRATION_SCHEMA_READBACK_FAILED');
  }
}

// Emit fixed categories only: raw CLI output may contain passwords, URLs or SQL.
// A diagnostic category never changes admission, apply, or history checks.
export function classifyReviewedCLIFailure(result) {
  if (result?.error?.code === 'ETIMEDOUT') return 'timeout';
  if (result?.error?.code === 'ENOBUFS') return 'output_limit';
  if (result?.error?.code === 'ENOENT') return 'executable_missing';
  if (result?.error?.code === 'EACCES') return 'executable_denied';
  if (result?.error) return 'spawn_error';
  if (result?.signal) return 'terminated';
  const output = String(result?.stderr ?? '') + '\n' + String(result?.stdout ?? '');
  if (/failed to write migration|failed to read migrations/i.test(output)) return 'migration_filesystem';
  if (/password authentication failed|SQLSTATE 28P01/i.test(output)) return 'database_authentication';
  if (/failed to connect|connection refused|no such host|network is unreachable|i\/o timeout/i.test(output)) return 'database_connection';
  if (/failed to scan|failed to read migration history|failed to query migration|cannot scan/i.test(output)) return 'history_read';
  if (/permission denied|SQLSTATE 42501/i.test(output)) return 'permission_denied';
  return 'nonzero_exit';
}

export function runReviewedCLI(args, options, spawn = spawnSync) {
  // Only these fixed operation names can be emitted; never echo argv.
  const operation = args[0] === 'link' ? 'link' :
    args[0] === 'migration' && args[1] === 'fetch' ? 'migration_fetch' :
    args[0] === 'db' && args[1] === 'push' ? 'db_push' : 'unknown';
  let result;
  try {
    result = spawn('supabase',args,{env:options.env,encoding:'utf8',timeout:180000,stdio:['ignore','pipe','pipe']});
  } catch {
    throw Error('REVIEWED_MIGRATION_CLI_FAILED:' + operation + '_spawn_error');
  }
  if (!result || result.error || result.status !== 0 || result.signal) {
    // Emit only the fixed operation and classification, never CLI-derived text.
    if (operation !== 'unknown') console.error(formatCliFailure([operation],result ?? {},options.env ?? {}).diagnostic);
    throw Error('REVIEWED_MIGRATION_CLI_FAILED:' + operation + '_' + classifyReviewedCLIFailure(result));
  }
  return result.stdout + '\n' + result.stderr;
}

// One transient Management API or GitHub failure must not kill a release:
// bounded retries with backoff absorb 429/5xx responses and network errors,
// and the stage tag names where an unclassified failure stopped the run.
// A later reviewed claim body must not be mistaken for database drift.
// Keep exact pins for every installed generation; unknown bodies still fail.
export function parisCoreClaimDigest(history) {
  // Generation Jan 2, 2027 (Crew 1's owner_agent claim): migration
  // 20270102023000 re-creates claim_paris_core_dispatch with the
  // owner_agent stamp in the dispatch UPDATE. The pin below is the
  // sha256 of that file's function body, verified equal to
  // production's live prosrc digest at reconciliation time (the
  // controller's final verification failed
  // PARIS_EXECUTION_GUARD_READBACK_FAILED:core_dispatch_digest on
  // every candidate whose history included 20270102023000 until this
  // generation was pinned — the selection fell through to the
  // 20261227090000 body, which production no longer runs).
  if (history.some(row=>row.version==='20270102023000' && row.name==='paris_claim_owner_agent'))
    return 'dc6a4d41973b44e324a6aff786c52885c1566498caadbf301327110a04befaa0';
  if (history.some(row=>row.version==='20261227090000' && row.name==='paris_claim_reconciles_orphaned_runs'))
    return '83ea9429ef242cca6830e1e5408089ad82a2b5c46b4e1789dd41903b33b4b9c3';
  if (history.some(row=>row.version==='20261226190000' && row.name==='paris_no_attempt_ceiling'))
    return '34c5475e62823c36f74d6475f12dc0c803ed4dff2c6177b2731d6d03fadb34df';
  return '2ef662c34f14e0dfe0c2fd521eaea1bd798b5e6e22bbd8aa39aeeca4d5d586dc';
}

// The execution guard has been replaced eight times; every generation
// is a legitimate installed state for the history that ends at it.
// The selection below is keyed on EVERY generation, latest first —
// the previous chain skipped the founding, terminal-status and
// atomic-core-dispatch generations, so a release read back against
// any history ending at one of those versions demanded a SUCCESSOR
// generation's body and failed a correctly-applied release
// (PARIS_EXECUTION_GUARD_READBACK_FAILED). Exact pins only: a body
// that matches no generation still fails the readback.
export function parisExecutionGuardDigest(history) {
  if (history.some(row=>row.version==='20261231120000'))
    return '53bf892ecb07677c4dab6c73923894d7641f73125960cf41a92aed3f12cebb36';
  if (history.some(row=>row.version==='20261229140000'))
    return '52b399fa7eee1abb714475a8c267163d4c418bdfb9dac8be4f4059c96b8e06a3';
  if (history.some(row=>row.version==='20261229040000'))
    return 'e892f53a12f87f0cf956740bf115ee46baaa8e25ef50b5492e5731fa5776dd5a';
  if (history.some(row=>row.version==='20261226210000'))
    return '693c998dbda6ff4d9a667c44e52920b4c2f58f4234173dad486dd60667c59716';
  if (history.some(row=>row.version==='20261226170000'))
    return '261b576db1197814f46a5d03407af15fbd59364afea66cf3488f2b13bdb60edc';
  if (history.some(row=>row.version==='20261226151000'))
    return '85a4127f16da4949f9c79c1144e6d23f98086777b95811085c86645d4c9e7243';
  if (history.some(row=>row.version==='20261225210000'))
    return 'd4d9186e6e229cf1ca5ea4c4274b2ad2c35221b193a7a777134c0838c7621e34';
  if (history.some(row=>row.version==='20261223120000'))
    return 'a1c8e482fe0c53652b0ec485c3d170785f305808ec4212f21751e3975094b71a';
  return '585c2e727db4be629701b3bb8c490d59d10b5a1eec7d1d8af402583794c1a165';
}

// reconcile_paris_unbound_dispatch has two installed generations:
// the body created by 20261226151000 and the body that replaced it
// in 20261226190000. The pin was unconditional on the newer body, so
// a history carrying the first generation without the second failed
// its own readback. Keyed on the successor's presence, like the
// claim digest above.
export function parisReconcileDigest(history) {
  if (history.some(row=>row.version==='20261226190000'))
    return 'fb062ba2390dea0b0cae320b4734e71b3ed08ef4589d39e1a2ff00aa7cffbc9d';
  return '16d5136dfe27ff2e0da47837d6e6843e27e255115c795dc3ed5534d17e23cca0';
}

// can_edit_digital_workbook has three reviewed generations. The
// exported hvacInstructorReadQuery const keeps the newest-only pin
// (its contract: older bodies fail), but the final-verification call
// site verifies against the history actually installed, so it uses
// hvacInstructorReadQueryFor(history): a release whose batch ends at
// an intermediate generation is read back against ITS body, not a
// successor's. This lag already killed one legitimate release
// (run 52795838010, REVIEWED_MIGRATION_HVAC_INSTRUCTOR_READBACK_FAILED).
export function parisWorkbookEditDigest(history) {
  if (history.some(row=>row.version==='20261230134500'))
    return '31d6bda7e3ab1617a971f9c18309fac9';
  if (history.some(row=>row.version==='20261229191000'))
    return '49c88a2b05b3830b10be9116e801477f';
  if (history.some(row=>row.version==='20261228143500'))
    return '189d44282ae0ffdbf5976a4ce0bc090c';
  return '31d6bda7e3ab1617a971f9c18309fac9';
}
export function hvacInstructorReadQueryFor(history) {
  return hvacInstructorReadQuery.replace(
    "md5(p.prosrc)='31d6bda7e3ab1617a971f9c18309fac9'",
    `md5(p.prosrc)='${parisWorkbookEditDigest(history)}'`);
}

export const reviewedRetryDelaysMs = [1000, 3000, 9000];
export const isRetryableReviewedHttpStatus = (status) => status === 429 || status >= 500;
let reviewedStage = 'startup';
const markReviewedStage = (stage) => { reviewedStage = stage; };
const reviewedStageOf = (error) => {
  const stage = String(error?.reviewedStage || reviewedStage || 'unknown').toLowerCase().replace(/[^a-z_]/g, '_');
  return stage || 'unknown';
};

export async function runReviewedMigrations({ env = process.env, root = process.cwd(), request = fetch,
  readHead = () => execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  runCLI = runReviewedCLI,
  verifySource = null,
} = {}) {
  const head = readHead();
  validateReviewedIdentity(env,head);
  markReviewedStage('verify_source');
  await (verifySource ?? (() => verifyPinnedSourceTrusted({ env, head })))();
  // Owner order (Elizabeth Greene, Dec 23, 2026): reviewed migrations no
  // longer require exact-commit CI success. The verifyCI seam and its stage
  // marker stay so failure diagnostics keep their shape; identity, source
  // hash, remote history and schema readback checks are unchanged.
  const verifyCI = async () => {};
  markReviewedStage('verify_ci');
  await verifyCI();
  markReviewedStage('source_files');
  const sources = new Map();
  for (const item of reviewedMigrations) {
    const sql = await readFile(join(root,'supabase','migrations',filename(item)));
    if (digest(sql) !== item.sha256) throw Error('REVIEWED_MIGRATION_SOURCE_HASH_MISMATCH');
    sources.set(item.version,sql);
  }
  const tagQueryError = (error, sql) => {
    if (error && typeof error === 'object' && !error.reviewedStage) {
      error.reviewedStage = `${reviewedStage}__${String(sql).toLowerCase().replace(/[^a-z]+/g, '_').slice(0, 48)}`;
    }
    return error;
  };
  async function query(sql, attempt = 0) {
    let response;
    try {
      response = await request(`https://api.supabase.com/v1/projects/${productionProject}/database/query`,{
        method:'POST',headers:{Authorization:`Bearer ${env.SUPABASE_ACCESS_TOKEN}`,'Content-Type':'application/json'},
        body:JSON.stringify({query:sql,read_only:true}),redirect:'error',signal:AbortSignal.timeout(30000),
      });
    } catch (error) {
      if (attempt < reviewedRetryDelaysMs.length) {
        await new Promise(resolve => setTimeout(resolve, reviewedRetryDelaysMs[attempt]));
        return query(sql, attempt + 1);
      }
      throw tagQueryError(error, sql);
    }
    if (!response.ok) {
      if (isRetryableReviewedHttpStatus(response.status) && attempt < reviewedRetryDelaysMs.length) {
        await new Promise(resolve => setTimeout(resolve, reviewedRetryDelaysMs[attempt]));
        return query(sql, attempt + 1);
      }
      const httpError = tagQueryError(Error('REVIEWED_MIGRATION_METADATA_HTTP_' + response.status), sql);
      // Carry the API's own error wording (scrubbed to letters/underscores)
      // so a rejected query names its server-side reason in the log.
      try {
        const body = await response.text();
        const scrubbed = String(body ?? '').replace(/[^a-zA-Z_ ]/g, '_').replace(/\s+/g, '_').slice(0, 160);
        if (scrubbed) httpError.apiDetail = scrubbed;
      } catch { /* body unreadable — the status line still reports */ }
      throw httpError;
    }
    let rows;
    try {
      rows = await response.json();
    } catch (error) {
      if (attempt < reviewedRetryDelaysMs.length) {
        await new Promise(resolve => setTimeout(resolve, reviewedRetryDelaysMs[attempt]));
        return query(sql, attempt + 1);
      }
      throw tagQueryError(error, sql);
    }
    if (!Array.isArray(rows)) throw Error('REVIEWED_MIGRATION_METADATA_INVALID');
    return rows;
  }
  markReviewedStage('remote_history');
  let history = await query(historyQuery);
  const lateVersion = holderMouReceiptMigration.version;
  const phase = env.HOLDER_MOU_PHASE || 'before-web';
  if (!['before-web','after-web'].includes(phase)) throw Error('REVIEWED_MIGRATION_HOLDER_PHASE_INVALID');
  const allPending = reviewedPending(history);
  const deferred = phase === 'before-web' && allPending.some(item => item.version === lateVersion);
  const requiredPending = rows => reviewedPending(rows).filter(item => !(deferred && item.version === lateVersion));
  const pending = requiredPending(history);
  if (phase === 'after-web' && pending.some(item => item.version !== lateVersion)) {
    throw Error('REVIEWED_MIGRATION_HOLDER_BASELINE_REQUIRED');
  }
  const originals = new Set(parisMigrations.map(item=>item.version));
  const checkpointVersion = parisCheckpointMigration.version;
  const mergeFenceVersion = parisMergeFenceMigration.version;
  const missingBaseline = pending.filter(item=>originals.has(item.version));
  const checkpoint = pending.filter(item=>item.version===checkpointVersion);
  const mergeFence = pending.filter(item=>item.version===mergeFenceVersion);
  const ownEngine = pending.filter(item=>item.version===parisOwnEngineMigration.version);
  const ownEngineInstalled = () => history.some(row=>row.version===parisOwnEngineMigration.version);
  // The settled PARIS profile for every phase that runs after the
  // merge-fence phase: once the own-engine successor is recorded, the
  // merge-fence profile no longer describes production (the approval
  // body pin moved), so later phases and the final readback assert the
  // own-engine profile instead. Evaluated from the history observed at
  // admission start; the successor itself applies in the final phase.
  const parisSettledSchemaQuery = ownEngineInstalled()?parisOwnEngineSchemaQuery:parisMergeFenceSchemaQuery;
  const storeVersions = new Set([...storeReviewedMigrations,...storeGuestRefundMigrations,...storeCheckout20261213Migrations,programOutboxMigration,externalTrainingMigration,tradeTuitionMigration,restrictedSourceAdminGrantMigration].map(item=>item.version));
  const storePending = pending.filter(item=>storeVersions.has(item.version));
  const other = pending.filter(item=>!storeVersions.has(item.version)&&!originals.has(item.version)&&item.version!==checkpointVersion&&item.version<mergeFenceVersion);
  const studioVersions = new Set(studioReviewMigrations.map(item=>item.version));
  const studioPending = pending.filter(item=>studioVersions.has(item.version));
  const councilPending = pending.filter(item=>item.version===councilReservationMigration.version);
  const enrollmentRequirementsVersions = new Set([enrollmentRequirementsMigration.version,enrollmentRequirementsSyncMigration.version]);
  const enrollmentRequirementsPending = pending.filter(item=>enrollmentRequirementsVersions.has(item.version));
  const orientationReconcilePending = pending.filter(item=>item.version===orientationReconcileMigration.version);
  const applicationSnagsPending = pending.filter(item=>item.version===applicationSnagsMigration.version);
  const barberWorkbookPending = pending.filter(item=>item.version===barberWorkbookSectionMigration.version);
  const hvacPathSeedPending = pending.filter(item=>item.version===hvacLearningPathSeedMigration.version);
  const videoClaimInspectionPending = pending.filter(item=>item.version===videoClaimInspectionMigration.version);
  const orientationPending = pending.filter(item=>item.version===hostShopOrientationMigration.version);
  const workbookSelfCheckPending = pending.filter(item=>item.version===workbookSelfCheckMigration.version);
  const workbookSelfCheckValidationPending = pending.filter(item=>item.version===workbookSelfCheckValidation.version);
  const hvacWrittenPending = pending.filter(item=>item.version===hvacWrittenMigration.version);
  const hvacInstructorReadPending = pending.filter(item=>item.version===hvacInstructorReadMigration.version);
  const adminStudentProgressPending = pending.filter(item=>item.version===adminStudentProgressMigration.version);
  const capstoneRecoveryPending = pending.filter(item=>item.version===capstoneRecoveryMigration.version);
  const icbpEmptyMediaPending = pending.filter(item=>item.version===icbpEmptyMediaMigration.version);
  const recoveryPending = pending.filter(item=>item.version===recoveryDispositionMigration.version);
  const terminalClaimPending = pending.filter(item=>item.version===terminalClaimMigration.version);
  const subscriptionsCleaningPending = pending.filter(item=>item.version===subscriptionsCleaningMigration.version);
  const holderCourseReadPending = pending.filter(item=>item.version===holderProgramCourseReadMigration.version);
  const executionPending = pending.filter(item=>item.version===executionMigration.version);
  const cnaCdlWiringPending = pending.filter(item=>item.version===cnaCdlWiringMigration.version);
  const qaGuardPending = pending.filter(item => item.version === qaSubmissionGuardMigration.version);
  const documentPolicyPending = pending.filter(item=>item.version===documentPolicyMigration.version);
  const interofficeAlertsPending = pending.filter(item=>item.version===interofficeAlertsMigration.version);
  const enrollmentRequirementsConvergencePending = pending.filter(item=>item.version===enrollmentRequirementsConvergenceMigration.version);
  const projectionPending = pending.filter(item=>item.version===holderMouProjectionMigration.version);
  const holderMouPending = pending.filter(item=>item.version===holderMouReceiptMigration.version);
  const foldPending = pending.filter(item=>foldMigrations.some(m=>m.version===item.version));
  const verifyFoldMigration = async (queryText, key, code) => {
    const [row] = await query(queryText);
    if (row?.[key] !== true) throw Error(code);
  };
  const verifyMarketingShell = () => verifyFoldMigration(marketingShellQuery,'marketing_shell_ready','REVIEWED_MIGRATION_MARKETING_SHELL_READBACK_FAILED');
  const verifyShellLmsRealData = () => verifyFoldMigration(shellLmsRealDataQuery,'shell_lms_real_data_ready','REVIEWED_MIGRATION_SHELL_LMS_REAL_DATA_READBACK_FAILED');
  const verifyAdminStoreShell = () => verifyFoldMigration(adminStoreShellQuery,'admin_store_shell_ready','REVIEWED_MIGRATION_ADMIN_STORE_SHELL_READBACK_FAILED');
  const verifyPhoneMailStudioShell = () => verifyFoldMigration(phoneMailStudioShellQuery,'phone_mail_studio_shell_ready','REVIEWED_MIGRATION_PHONE_MAIL_STUDIO_SHELL_READBACK_FAILED');
  const verifyAiLanesDrain = () => verifyFoldMigration(aiLanesDrainQuery,'ai_lanes_drain_ready','REVIEWED_MIGRATION_AI_LANES_DRAIN_READBACK_FAILED');
  const verifySubscriptionsCleaning = () => verifyFoldMigration(subscriptionsCleaningQuery,'subscriptions_cleaning_ready','REVIEWED_MIGRATION_SUBSCRIPTIONS_CLEANING_READBACK_FAILED');
  const verifyTaxWorkspace = () => verifyFoldMigration(taxWorkspaceQuery,'tax_workspace_ready','REVIEWED_MIGRATION_TAX_WORKSPACE_READBACK_FAILED');
  const invictaPending = invictaExecutionMigrations.map(m=>pending.filter(item=>item.version===m.version));
  const invictaInspectionUpgradeVersion = invictaInspectionLeaseReclaimMigrations[0].version;
  const invictaInspectionUpgradePending = pending.filter(item=>item.version===invictaInspectionUpgradeVersion);
  const inspectionUpgradeInstalled = () => history.some(row=>row.version===invictaInspectionUpgradeVersion);
  const invictaCandidateUpgradePending = pending.filter(item=>item.version===invictaCandidateReceiptUpgrade.version);
  const candidateUpgradeInstalled = () => history.some(row=>row.version===invictaCandidateReceiptUpgrade.version);
  if ((inspectionUpgradeInstalled() || candidateUpgradeInstalled()) && invictaPending.some(batch=>batch.length)) {
    throw Error('REVIEWED_MIGRATION_INVICTA_HISTORY_INVALID');
  }
  const verifyInvictaPrerequisites = () => verifyFoldMigration(invictaExecutionPrerequisitesQuery,'invicta_execution_prerequisites_ready','REVIEWED_MIGRATION_INVICTA_PREREQUISITES_FAILED');
  // Use the ledger observed at each phase, including the verified receipt
  // appended by runPhase. A pending successor must not invalidate the exact
  // installed predecessor, and a recorded successor may never use it.
  const verifyInvicta = i => i===0 && !inspectionUpgradeInstalled()
    ? verifyFoldMigration(invictaInspectionPredecessorQuery,'invicta_inspection_predecessor_ready','REVIEWED_MIGRATION_INVICTA_READBACK_FAILED')
    : i===1 && !candidateUpgradeInstalled()
      ? verifyFoldMigration(invictaCandidateReceiptPredecessorQuery,'invicta_candidate_predecessor_ready','REVIEWED_MIGRATION_INVICTA_READBACK_FAILED')
      : verifyFoldMigration(invictaExecutionReadbackQueries[i],invictaExecutionReadbackKeys[i],'REVIEWED_MIGRATION_INVICTA_READBACK_FAILED');
  const afterMergeFence = pending.filter(item=>item.version!==invictaInspectionUpgradeVersion&&item.version!==invictaCandidateReceiptUpgrade.version&&!invictaExecutionMigrations.some(m=>m.version===item.version)&&!foldMigrations.some(m=>m.version===item.version)&&item.version!==holderMouProjectionMigration.version&&item.version!==holderMouReceiptMigration.version&&!storeVersions.has(item.version)&&!studioVersions.has(item.version)&&item.version!==councilReservationMigration.version&&!enrollmentRequirementsVersions.has(item.version)&&item.version!==orientationReconcileMigration.version&&item.version!==applicationSnagsMigration.version&&item.version!==hvacLearningPathSeedMigration.version&&item.version!==workbookSelfCheckMigration.version&&item.version!==workbookSelfCheckValidation.version&&item.version!==interofficeAlertsMigration.version&&item.version!==enrollmentRequirementsConvergenceMigration.version&&item.version!==barberWorkbookSectionMigration.version&&item.version!==videoClaimInspectionMigration.version&&item.version!==hostShopOrientationMigration.version&&item.version!==hvacInstructorReadMigration.version&&item.version!==hvacWrittenMigration.version&&item.version!==adminStudentProgressMigration.version&&item.version!==capstoneRecoveryMigration.version&&item.version!==icbpEmptyMediaMigration.version&&item.version!==documentPolicyMigration.version&&item.version!==holderProgramCourseReadMigration.version&&item.version!==cnaCdlWiringMigration.version&&item.version!==executionMigration.version&&item.version!==parisOwnEngineMigration.version&&item.version>mergeFenceVersion);
  const enrolled = new Set(history.map(row=>row.version));
  const prefixLength = parisMigrations.length-missingBaseline.length;
  if (parisMigrations.some((item,index)=>enrolled.has(item.version)!==(index<prefixLength)) ||
      (missingBaseline.length && !checkpoint.length)||(!mergeFence.length && checkpoint.length)) {
    throw Error('REVIEWED_MIGRATION_PARIS_BASELINE_HISTORY_INVALID');
  }
  const assertInstalledPhase = async sql => {
    const [paris] = await query(sql);
    requireParisSchema(paris?.paris_schema_state);
  };
  const [policyBaseline] = await query(parisPolicyQuery);
  requireParisPolicyBaseline(policyBaseline?.paris_policy_state);
  let expectedPolicies = policyBaseline.paris_policy_state;
  const verifyStudioReview = async () => {
    const [row] = await query(studioReviewSchemaQuery);
    requireStudioReviewSchema(row?.studio_review_schema);
  };
  const acceptInstalledStudioPolicy = async () => {
    await verifyStudioReview();
    const [row] = await query(parisPolicyQuery);
    const policies = row?.paris_policy_state;
    requireParisPolicyBaseline(policies);
    // The pinned migration adds exactly one restrictive policy. Preserve every
    // existing policy and require the full verified result on later reads.
    const previous = policies.map(entry=>entry.table==='studio_runs'
      ? {...entry,policies:entry.policies.filter(policy=>policy.name!==studioReviewPolicy)}
      : entry);
    if (!policies.some(entry=>entry.table==='studio_runs' && entry.policies.some(policy=>policy.name===studioReviewPolicy))) {
      throw Error('REVIEWED_MIGRATION_PARIS_POLICY_READBACK_FAILED');
    }
    requireParisPolicyBaseline(expectedPolicies,previous);
    expectedPolicies = policies;
  };
  const verifyPolicies = async () => {
    const [current] = await query(parisPolicyQuery);
    requireParisPolicyBaseline(expectedPolicies,current?.paris_policy_state??null);
  };
  const installedProfile=checkpoint.length?parisSchemaQuery:mergeFence.length?parisCheckpointSchemaQuery:parisSettledSchemaQuery;
  markReviewedStage('installed_schema');
  if (!missingBaseline.length) await assertInstalledPhase(installedProfile);
  const verifyMergeFenceQuiescence=async()=>{
    const [gate]=await query(`select jsonb_build_object(
      'paused', (select not enabled from public.paris_autopilot_policy where id=true),
      'active_intents', (select count(*) from public.paris_code_repairs
         where status='validating' and verification ? 'protectedMergeRequest')
    ) as paris_merge_fence_preflight`);
    if(gate?.paris_merge_fence_preflight?.paused!==true||gate.paris_merge_fence_preflight.active_intents!==0)
      throw Error('REVIEWED_MIGRATION_PARIS_MERGE_FENCE_NOT_QUIESCENT');
    // Independently check all currently runnable protected merge workflow
    // states. Empty, complete readbacks are required; missing metadata fails.
    for(const status of ['queued','in_progress','waiting','requested','pending']){
      for(const workflow of ['paris-protected-merge.yml','paris-code-repair.yml']){
        const response=await request(`https://api.github.com/repos/elevate-for-humanity/Elevate-lms/actions/workflows/${workflow}/runs?branch=main&status=${status}&per_page=1`,{
          headers:{Authorization:`Bearer ${env.GH_TOKEN}`,Accept:'application/vnd.github+json'},
          redirect:'error',signal:AbortSignal.timeout(15000),
        });
        if(!response.ok)throw Error('REVIEWED_MIGRATION_PARIS_MERGE_FENCE_RUN_READ_FAILED');
        const inventory=await response.json();
        if(inventory.total_count!==0||!Array.isArray(inventory.workflow_runs)||inventory.workflow_runs.length!==0)
          throw Error('REVIEWED_MIGRATION_PARIS_MERGE_FENCE_RUNS_NOT_DRAINED');
      }
    }
  };
  const apply = env.APPLY_REVIEWED_MIGRATIONS === 'true';
  // Stop before any migration CLI operation when retiring training would
  // strand a program. The read-only audit and isolated SQL rehearsal remain available.
  if (apply && pending.some(item=>item.version===externalTrainingMigration.version)) {
    const catalog = await query(`select ${trainingColumns} from public.program_external_courses order by id`);
    if (!checkTrainingReplacements(catalog).ok) throw Error('REVIEWED_MIGRATION_TRAINING_REPLACEMENTS_REQUIRED');
  }
  const verifyOrientationPrerequisites = async () => {
    const [orientation] = await query(orientationPrerequisitesQuery);
    if (orientation?.orientation_prerequisites_ready !== true) {
      throw Error('REVIEWED_MIGRATION_ORIENTATION_PREREQUISITES_FAILED');
    }
  };
  const verifyHvacPublication = async () => {
    const [row] = await query(hvacInstructorPrerequisitesQuery);
    if (row?.hvac_instructor_publication_ready !== true) throw Error('REVIEWED_MIGRATION_HVAC_INSTRUCTOR_PUBLICATION_FAILED');
  };
  if (hvacInstructorReadPending.length || hvacWrittenPending.length) await verifyHvacPublication();
  const verifyRecoveryPrerequisites = async () => {
    const [row] = await query(recoveryPrerequisitesQuery);
    if (row?.recovery_prerequisites_ready !== true) throw Error('REVIEWED_MIGRATION_RECOVERY_PREREQUISITES_FAILED');
  };
  const verifyRecoveryDisposition = async () => {
    const [row] = await query(recoveryDispositionQuery);
    if (row?.recovery_disposition_ready !== true) throw Error('REVIEWED_MIGRATION_RECOVERY_DISPOSITION_READBACK_FAILED');
  };
  const verifyExecutionGuard = async () => {
    const coreDispatchInstalled=history.some(row=>row.version==='20261226151000');
    const guardDigest=parisExecutionGuardDigest(history);
    const [state] = await query(`select (
      exists(select from pg_trigger where tgrelid='public.paris_code_repairs'::regclass
        and tgname='paris_execution_guard' and tgenabled in ('O','A') and tgtype=23
        and tgfoid=to_regprocedure('public.guard_paris_execution()'))
      and (select count(*)=3 from (values
        ('public.guard_paris_execution()', '${guardDigest}'),
        ('public.claim_exact_paris_merge_owner_v3(uuid,bigint,bigint,text,bigint,integer,text)', '892628164a34cd6e4a0a82f975af7b0653402786ffd99ecf08223fd2eae800c3'),
        ('public.record_exact_paris_merge_receipt_v3(uuid,bigint,bigint,text,bigint,integer,text,jsonb)', '51318e6e8e378e448e9d197b6a028f8f9882498d2244ec5f01393dea554de341')
      ) as expected(signature,digest) join pg_proc p on p.oid=to_regprocedure(signature)
        where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=digest
          and not has_function_privilege('anon',p.oid,'execute')
          and not has_function_privilege('authenticated',p.oid,'execute'))
      ${coreDispatchInstalled?`and (select count(*)=2 from (values
        ('public.claim_paris_core_dispatch(uuid,bigint,integer,integer,jsonb,jsonb,jsonb)','${parisCoreClaimDigest(history)}'),
        ('public.reconcile_paris_unbound_dispatch(uuid,bigint,integer,timestamp with time zone,boolean)','${parisReconcileDigest(history)}')
      ) as expected(signature,digest) join pg_proc p on p.oid=to_regprocedure(signature)
        where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=digest
          and not has_function_privilege('anon',p.oid,'execute')
          and not has_function_privilege('authenticated',p.oid,'execute')
          and has_function_privilege('service_role',p.oid,'execute'))`:''}
      and exists(select from pg_class where oid=to_regclass('public.paris_execution_runs') and relrowsecurity)
      and (select count(*)=3 from information_schema.columns where table_schema='public'
       and (table_name,column_name,udt_name) in (('paris_autopilot_policy','pilot_repair_id','uuid'),
        ('paris_code_repairs','worker_lease_until','timestamptz'),('paris_code_repairs','transition_guard','jsonb')))
    ) as execution_guard_ready`);
    if (state?.execution_guard_ready!==true) {
      // Name the failing component instead of failing mute (Dec 29,
      // 2026: release run 52537091077, pinned at pre-fix 8f4fe106,
      // died at this readback with cause_none — the aggregate boolean
      // could not say that the live guard body had moved to the
      // dissent generation while the pinned digest selection still
      // named the lease-window body). The aggregate query above
      // stays the contract; this second read only partitions the
      // same conditions so the thrown error names the first one
      // that does not hold. Nothing is re-checked more loosely:
      // the release still fails unless every component holds.
      const [diag] = await query(`select (
        exists(select from pg_trigger where tgrelid='public.paris_code_repairs'::regclass
          and tgname='paris_execution_guard' and tgenabled in ('O','A') and tgtype=23
          and tgfoid=to_regprocedure('public.guard_paris_execution()'))
      ) as trigger_ok, (
        select count(*)=1 from (values
          ('public.guard_paris_execution()', '${guardDigest}')
        ) as expected(signature,digest) join pg_proc p on p.oid=to_regprocedure(signature)
          where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=digest
            and not has_function_privilege('anon',p.oid,'execute')
            and not has_function_privilege('authenticated',p.oid,'execute')
      ) as guard_digest_ok, (
        select count(*)=1 from (values
          ('public.claim_exact_paris_merge_owner_v3(uuid,bigint,bigint,text,bigint,integer,text)', '892628164a34cd6e4a0a82f975af7b0653402786ffd99ecf08223fd2eae800c3')
        ) as expected(signature,digest) join pg_proc p on p.oid=to_regprocedure(signature)
          where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=digest
            and not has_function_privilege('anon',p.oid,'execute')
            and not has_function_privilege('authenticated',p.oid,'execute')
      ) as merge_owner_digest_ok, (
        select count(*)=1 from (values
          ('public.record_exact_paris_merge_receipt_v3(uuid,bigint,bigint,text,bigint,integer,text,jsonb)', '51318e6e8e378e448e9d197b6a028f8f9882498d2244ec5f01393dea554de341')
        ) as expected(signature,digest) join pg_proc p on p.oid=to_regprocedure(signature)
          where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=digest
            and not has_function_privilege('anon',p.oid,'execute')
            and not has_function_privilege('authenticated',p.oid,'execute')
      ) as merge_receipt_digest_ok
      ${coreDispatchInstalled?`, (
        select count(*)=2 from (values
          ('public.claim_paris_core_dispatch(uuid,bigint,integer,integer,jsonb,jsonb,jsonb)','${parisCoreClaimDigest(history)}'),
          ('public.reconcile_paris_unbound_dispatch(uuid,bigint,integer,timestamp with time zone,boolean)','${parisReconcileDigest(history)}')
        ) as expected(signature,digest) join pg_proc p on p.oid=to_regprocedure(signature)
          where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=digest
            and not has_function_privilege('anon',p.oid,'execute')
            and not has_function_privilege('authenticated',p.oid,'execute')
            and has_function_privilege('service_role',p.oid,'execute')
      ) as core_dispatch_ok`:', true as core_dispatch_ok'}, (
        exists(select from pg_class where oid=to_regclass('public.paris_execution_runs') and relrowsecurity)
      ) as execution_runs_ok, (
        select count(*)=3 from information_schema.columns where table_schema='public'
         and (table_name,column_name,udt_name) in (('paris_autopilot_policy','pilot_repair_id','uuid'),
          ('paris_code_repairs','worker_lease_until','timestamptz'),('paris_code_repairs','transition_guard','jsonb'))
      ) as schema_columns_ok`).catch(()=>[]);
      const component = diag ? [
        ['trigger',diag.trigger_ok],['guard_digest',diag.guard_digest_ok],
        ['merge_owner_digest',diag.merge_owner_digest_ok],['merge_receipt_digest',diag.merge_receipt_digest_ok],
        ['core_dispatch_digest',diag.core_dispatch_ok],['execution_runs',diag.execution_runs_ok],
        ['schema_columns',diag.schema_columns_ok],
      ].find(([,ok])=>ok!==true)?.[0] : undefined;
      throw Error('PARIS_EXECUTION_GUARD_READBACK_FAILED' + (component ? `:${component}` : ''));
    }
  };
  const verifyCnaCdlWiring = async () => {
    const [row] = await query(cnaCdlWiringQuery);
    if (row?.cna_cdl_wiring_ready !== true) throw Error('REVIEWED_MIGRATION_CNA_CDL_WIRING_READBACK_FAILED');
  };
  const verifyQaSubmissionGuard = async () => {
    const [row] = await query(qaSubmissionGuardQuery);
    if (row?.qa_submission_guard_ready !== true) throw Error('REVIEWED_MIGRATION_QA_GUARD_READBACK_FAILED');
  };
  if (!qaGuardPending.length) await verifyQaSubmissionGuard();
  const verifyTerminalClaim = async (allowOriginal = false) => {
    const [row] = await query(terminalClaimQuery(allowOriginal));
    if (row?.terminal_claim_ready !== true) throw Error('REVIEWED_MIGRATION_TERMINAL_CLAIM_READBACK_FAILED');
  };
  markReviewedStage('release_preflight');
  // A fresh QA database may still need the canonical graph/checkpoint phases.
  // The Invicta phase boundaries always verify prerequisites again before write.
  if (!missingBaseline.length && !checkpoint.length) await verifyInvictaPrerequisites();
  for (let i=0;i<invictaExecutionMigrations.length;i++) {
    if (!invictaPending[i].length) await verifyInvicta(i);
  }
  await verifyTerminalClaim(terminalClaimPending.length > 0);
  if (!subscriptionsCleaningPending.length) await verifySubscriptionsCleaning();
  await verifyRecoveryPrerequisites();
  if (!recoveryPending.length) await verifyRecoveryDisposition();
  if (orientationReconcilePending.length) await verifyOrientationPrerequisites();
  // Do not partially apply the earlier phases when the combined production
  // release already cannot proceed. The v10 checks also run at its write boundary.
  if (apply && mergeFence.length) await verifyMergeFenceQuiescence();
  const dryRunMigrations = [];
  const temporary = await mkdtemp(join(tmpdir(),'efh-reviewed-migrations-'));
  const cli = args => runCLI([...args,'--workdir',temporary,'--yes'],{env});
  try {
    const migrationDir = join(temporary,'supabase','migrations');
    await mkdir(migrationDir,{recursive:true});
    await writeFile(join(temporary,'supabase','config.toml'),`project_id = "${productionProject}"\n`);
    // The CLI link/fetch cross-check exists to prepare and guard an actual
    // push: it reconciles the CLI's view of remote history against the
    // Management-API history before any phase writes. When the reviewed
    // pending set is empty there is nothing to push, and production state
    // is already fully verified by the Management-API history validation
    // above (reviewedPending) plus the final_verification schema readbacks
    // below — so the link/fetch stage is skipped. This also keeps a stale
    // CLI database credential (the link step authenticates with the DB
    // password) from blocking a release that needs no migration writes
    // (Dec 24, 2026: release run 51618904024 failed at cli_link_fetch with
    // an empty pending set). Whenever any migration IS pending, the stage
    // runs exactly as before.
    let fetched = [];
    if (pending.length) {
      markReviewedStage('cli_link_fetch');
      await cli(['link','--project-ref',productionProject]);
      await cli(['migration','fetch','--remote']);
      fetched = await readdir(migrationDir);
      const fetchedVersions = fetched.map(file => file.match(/^(\d{14,17})_[a-zA-Z0-9_-]+\.sql$/)?.[1]);
      if (fetchedVersions.some(version => !version) ||
        JSON.stringify([...fetchedVersions].sort()) !== JSON.stringify(history.map(row=>row.version).sort())) {
        throw Error('REVIEWED_MIGRATION_FETCH_HISTORY_MISMATCH');
      }
    }
    const files = new Set(fetched);
    const staged = [];
    const byVersion = rows => rows.map(({version,name})=>({version,name})).sort((a,b)=>a.version.localeCompare(b.version));
    const verifyHistory = async () => {
      const actual = await query(historyQuery);
      reviewedPending(actual);
      if (JSON.stringify(byVersion(actual))!==JSON.stringify(byVersion(history))) {
        throw Error('REVIEWED_MIGRATION_REMOTE_HISTORY_CHANGED');
      }
    };
    const verifyFiles = async () => {
      if (JSON.stringify((await readdir(migrationDir)).sort())!==JSON.stringify([...files].sort())) {
        throw Error('REVIEWED_MIGRATION_ISOLATED_FILES_CHANGED');
      }
      for (const item of staged) {
        if (digest(await readFile(join(migrationDir,filename(item))))!==item.sha256) {
          throw Error('REVIEWED_MIGRATION_SOURCE_HASH_MISMATCH');
        }
      }
    };
    // A later phase does not exist in the isolated source directory until its
    // predecessor has committed and the exact live readback has succeeded.
    const verifyOrientationScope = async () => {
      const [orientation] = await query(orientationScopeQuery);
      if (orientation?.orientation_scope_ready !== true) {
        throw Error('REVIEWED_MIGRATION_ORIENTATION_SCOPE_READBACK_FAILED');
      }
    };
    const runPhase = async (batch, {before, after, quiescence, afterWrite, verifyApplied} = {}) => {
      if (!batch.length) return;
      await verifyHistory();
      await verifyPolicies();
      if (before) await assertInstalledPhase(before);
      if (quiescence) await quiescence();
      for (const item of batch) {
        await writeFile(join(migrationDir,filename(item)),sources.get(item.version),{flag:'wx'});
        staged.push(item);
        files.add(filename(item));
      }
      const outOfOrder = batch.some(item=>history.some(row=>row.version>item.version));
      const pushArgs = ['db','push','--remote','--skip-vault',...(outOfOrder?['--include-all']:[])];
      await verifyFiles();
      validateReviewedDryRun(await cli([...pushArgs,'--dry-run']),batch);
      dryRunMigrations.push(...batch.map(item=>item.version));
      if (!apply) return;
      await verifyCI();
      await verifyHistory();
      await verifyFiles();
      await verifyPolicies();
      if (before) await assertInstalledPhase(before);
      if (quiescence) await quiescence();
      await cli(pushArgs);
      history = byVersion([...history,...batch.map(({version,name})=>({version,name}))]);
      await verifyHistory();
      if (afterWrite) await afterWrite();
      if (after) await assertInstalledPhase(after);
      if (verifyApplied) await verifyApplied();
      await verifyPolicies();
    };
    // When auditing a fresh or partial target, only the first feasible phase
    // is dry-run; do not imply later SQL was rehearsed before its prerequisite.
    const phases = [
      [missingBaseline,{after:parisSchemaQuery}],
      [other,{before:installedProfile}],
      [checkpoint,{before:parisSchemaQuery,after:parisCheckpointSchemaQuery}],
      [mergeFence,{before:parisCheckpointSchemaQuery,after:parisMergeFenceSchemaQuery,quiescence:verifyMergeFenceQuiescence}],
      [afterMergeFence.filter(item => item.version !== recoveryDispositionMigration.version &&
        item.version !== terminalClaimMigration.version && item.version !== qaSubmissionGuardMigration.version),
        {before:parisSettledSchemaQuery}],
      [storePending,{before:parisSettledSchemaQuery}],
      [projectionPending,{before:parisSettledSchemaQuery}],
      [holderMouPending,{before:parisSettledSchemaQuery,quiescence:()=>verifyServingHolderWriters(env,request)}],
      [documentPolicyPending,{before:parisSettledSchemaQuery}],
      [councilPending,{before:parisSettledSchemaQuery}],
      [studioPending,{before:parisSettledSchemaQuery,afterWrite:
        studioPending.some(item=>item.version===studioReviewMigrations[0].version) ? acceptInstalledStudioPolicy : verifyStudioReview}],
      [recoveryPending,{before:parisSettledSchemaQuery,quiescence:verifyRecoveryPrerequisites,verifyApplied:verifyRecoveryDisposition}],
      [enrollmentRequirementsPending,{before:parisSettledSchemaQuery}],
      [orientationReconcilePending,{quiescence:verifyOrientationPrerequisites,verifyApplied:verifyOrientationScope}],
      [applicationSnagsPending,{before:parisSettledSchemaQuery}],
      [barberWorkbookPending,{before:parisSettledSchemaQuery}],
      [hvacPathSeedPending,{before:parisSettledSchemaQuery}],
      [interofficeAlertsPending,{before:parisSettledSchemaQuery}],
      [enrollmentRequirementsConvergencePending,{before:parisSettledSchemaQuery}],
      [videoClaimInspectionPending,{before:parisSettledSchemaQuery}],
      [orientationPending,{before:parisSettledSchemaQuery}],
      [workbookSelfCheckPending,{before:parisSettledSchemaQuery}],
      [workbookSelfCheckValidationPending,{before:parisSettledSchemaQuery}],
      [hvacInstructorReadPending,{before:parisSettledSchemaQuery,quiescence:verifyHvacPublication}],
      [hvacWrittenPending,{before:parisSettledSchemaQuery,quiescence:verifyHvacPublication}],
      [adminStudentProgressPending,{before:parisSettledSchemaQuery}],
      [capstoneRecoveryPending,{before:parisSettledSchemaQuery}],
      [icbpEmptyMediaPending,{before:parisSettledSchemaQuery}],
      [terminalClaimPending,{before:parisSettledSchemaQuery,quiescence:()=>verifyTerminalClaim(true),verifyApplied:verifyTerminalClaim}],
      [holderCourseReadPending,{before:parisSettledSchemaQuery}],
      [cnaCdlWiringPending,{before:parisSettledSchemaQuery,verifyApplied:verifyCnaCdlWiring}],
      [qaGuardPending,{before:parisSettledSchemaQuery,verifyApplied:verifyQaSubmissionGuard}],
      [executionPending,{before:parisSettledSchemaQuery,verifyApplied:verifyExecutionGuard}],
      [foldPending.filter(item=>item.version===marketingShellMigration.version),{before:parisSettledSchemaQuery,verifyApplied:verifyMarketingShell}],
      [foldPending.filter(item=>item.version===shellLmsRealDataMigration.version),{before:parisSettledSchemaQuery,verifyApplied:verifyShellLmsRealData}],
      [foldPending.filter(item=>item.version===adminStoreShellMigration.version),{before:parisSettledSchemaQuery,verifyApplied:verifyAdminStoreShell}],
      [foldPending.filter(item=>item.version===phoneMailStudioShellMigration.version),{before:parisSettledSchemaQuery,verifyApplied:verifyPhoneMailStudioShell}],
      [foldPending.filter(item=>item.version===aiLanesDrainMigration.version),{before:parisSettledSchemaQuery,verifyApplied:verifyAiLanesDrain}],
      [foldPending.filter(item=>item.version===subscriptionsCleaningMigration.version),{before:parisSettledSchemaQuery,verifyApplied:verifySubscriptionsCleaning}],
      [foldPending.filter(item=>item.version===taxWorkspaceMigration.version),{before:parisSettledSchemaQuery,verifyApplied:verifyTaxWorkspace}],
      ...invictaPending.map((batch,i)=>[batch,{before:parisSettledSchemaQuery,
        quiescence:async()=>{await verifyInvictaPrerequisites();for(let j=0;j<i;j++) await verifyInvicta(j);},
        verifyApplied:()=>verifyInvicta(i)}]),
      // A fresh database must install the three base Invicta contracts first.
      // On an existing database prove the original inspection body immediately
      // before the write and the exact upgraded body/heartbeat after receipt.
      [invictaInspectionUpgradePending,{before:parisSettledSchemaQuery,
        quiescence:async()=>{await verifyInvictaPrerequisites();await verifyInvicta(0);},
        verifyApplied:()=>verifyInvicta(0)}],
      [invictaCandidateUpgradePending,{before:parisSettledSchemaQuery,
        quiescence:async()=>{await verifyInvictaPrerequisites();await verifyInvicta(1);},
        verifyApplied:()=>verifyInvicta(1)}],
      // The own-engine successor runs last: every earlier phase asserts
      // the pre-successor profile, and only this phase may move the
      // approval body pin to the own-engine profile it then verifies.
      [ownEngine,{before:parisSettledSchemaQuery,after:parisOwnEngineSchemaQuery}],
    ];
    markReviewedStage('migration_phases');
    for (const [batch,checks] of phases) {
      if (!batch.length) continue;
      await runPhase(batch,checks);
      if (!apply) break;
    }
    markReviewedStage('final_verification');
    if (apply || !pending.length) {
      if (requiredPending(await query(historyQuery)).length) throw Error('REVIEWED_MIGRATION_LEDGER_READBACK_FAILED');
      const [orientation] = await query(hostShopOrientationSchemaQuery);
      requireHostShopOrientationSchema(orientation?.host_shop_orientation_state);
      if (hvacInstructorReadPending.length || hvacWrittenPending.length) await verifyHvacPublication();
      const [written] = await query(hvacWrittenQuery);
      if (written?.hvac_written_ready !== true) throw Error('REVIEWED_MIGRATION_HVAC_WRITTEN_READBACK_FAILED');
      const [instructor] = await query(hvacInstructorReadQueryFor(history));
      if (instructor?.hvac_instructor_read_ready !== true) throw Error('REVIEWED_MIGRATION_HVAC_INSTRUCTOR_READBACK_FAILED');
      const [holderCourseRead] = await query(holderProgramCourseReadQuery);
      if (holderCourseRead?.holder_program_course_read_ready !== true) throw Error('REVIEWED_MIGRATION_HOLDER_COURSE_READ_READBACK_FAILED');
      const [capstoneRecovery] = await query(capstoneRecoverySchemaQuery);
      if (capstoneRecovery?.icbp_capstone_recovery_ready !== true) throw Error('REVIEWED_MIGRATION_ICBP_CAPSTONE_RECOVERY_READBACK_FAILED');
      const [emptyMedia] = await query(icbpEmptyMediaSchemaQuery);
      if (emptyMedia?.icbp_empty_media_ready !== true) throw Error('REVIEWED_MIGRATION_ICBP_EMPTY_MEDIA_READBACK_FAILED');
      await verifyRecoveryPrerequisites();
      await verifyRecoveryDisposition();
      await verifyTerminalClaim();
      await verifyCnaCdlWiring();
      await verifyQaSubmissionGuard();
      await verifyExecutionGuard();
      await verifyMarketingShell();
      await verifyShellLmsRealData();
      await verifyAdminStoreShell();
      await verifyPhoneMailStudioShell();
      await verifyAiLanesDrain();
      await verifySubscriptionsCleaning();
      await verifyTaxWorkspace();
      await verifyInvictaPrerequisites();
      for(let i=0;i<invictaExecutionMigrations.length;i++) await verifyInvicta(i);
      const [documentPolicy] = await query(documentPolicyQuery);
      if (documentPolicy?.paris_document_policy_ready !== true) {
        throw Error('REVIEWED_MIGRATION_PARIS_DOCUMENT_POLICY_READBACK_FAILED');
      }
      const rows = await query(stateQueryFor(history));
      // Query the new table only after its existence has been independently read.
      if (rows[0]?.reviewed_release_state?.publication_table !== true) throw Error('REVIEWED_MIGRATION_SCHEMA_READBACK_FAILED');
      const coverage = await query(coverageQuery);
      validateReviewedSchema(rows[0].reviewed_release_state,coverage[0]?.missing_publication_snapshots);
      const [paperwork] = await query(learnerPaperworkQuery);
      if (paperwork?.learner_paperwork_state?.learner_document_guard_enabled !== true ||
          paperwork?.learner_paperwork_state?.learner_document_guard_matches !== true ||
          paperwork?.learner_paperwork_state?.learner_document_classifier_matches !== true ||
          paperwork?.learner_paperwork_state?.learner_document_verifier_matches !== true) {
        throw Error('REVIEWED_MIGRATION_LEARNER_PAPERWORK_READBACK_FAILED');
      }
      const [crm] = await query(enrollmentCrmProjectionQuery);
      if (crm?.enrollment_crm_projection_ready !== true) {
        throw Error('REVIEWED_MIGRATION_ENROLLMENT_CRM_READBACK_FAILED');
      }
      const [projection] = await query(holderMouProjectionQuery);
      if (projection?.holder_mou_projection_retired !== true) throw Error('REVIEWED_MIGRATION_HOLDER_PROJECTION_READBACK_FAILED');
      if (!deferred) {
        const [holderMou] = await query(holderMouReceiptSchemaQuery);
        if (holderMou?.holder_mou_receipts_protected !== true) throw Error('REVIEWED_MIGRATION_HOLDER_MOU_READBACK_FAILED');
      }
      await verifyOrientationScope();
      const [council] = await query(councilReservationQuery);
      if (council?.council_reservation_ready !== true) throw Error('REVIEWED_MIGRATION_COUNCIL_RESERVATION_READBACK_FAILED');
      const [workbook] = await query(workbookSelfCheckQuery);
      if (workbook?.workbook_self_check_ready !== true) throw Error('REVIEWED_MIGRATION_WORKBOOK_SELF_CHECK_READBACK_FAILED');
      const storeState = {};
      for (const [key, sql] of storeSchemaQueries) {
        const [row] = await query(sql);
        storeState[key] = row?.[key];
      }
      if (['rpc_contracts','receipt_access','catalog_columns','tier_identity','program_outbox','external_training'].some(
        key => storeState[key] !== true)) throw Error('REVIEWED_MIGRATION_STORE_SCHEMA_READBACK_FAILED');
      await assertInstalledPhase(ownEngineInstalled()?parisOwnEngineSchemaQuery:parisMergeFenceSchemaQuery);
      await verifyStudioReview();
      await verifyPolicies();
      await verifyCI();
    }
    return {scope:'reviewed-2912',commit:env.GITHUB_SHA,mode:apply?'apply':'audit',
      migrations:pending.map(item=>item.version),dryRunMigrations,receiptPhase:phase,
      deferredMigrations:deferred?[lateVersion]:[],baselineVerified:apply || !pending.length,schemaVerified:!deferred && (apply || !pending.length)};
  } catch (error) {
    if (error && typeof error === 'object' && !error.reviewedStage) error.reviewedStage = reviewedStage;
    throw error;
  } finally {
    // Fetched historical SQL can include sensitive literals. Never upload it.
    await rm(temporary,{recursive:true,force:true});
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runReviewedMigrations().then(result=>console.log(JSON.stringify(result))).catch(error=>{
    // Classify by prefix, not the digit-free pattern: classified messages
    // legitimately end in an HTTP status (…_HTTP_503) or carry lowercase
    // segments, and the pattern silently collapsed those to the generic
    // line — hiding the owner-run failures behind REVIEWED_MIGRATION_FAILED.
    const classified = typeof error?.message === 'string' && error.message.startsWith('REVIEWED_MIGRATION_');
    console.error(classified?error.message:`REVIEWED_MIGRATION_FAILED:${reviewedStageOf(error)}`);process.exitCode=1;
    if (error?.reviewedStage) console.error(`REVIEWED_MIGRATION_AT:${reviewedStageOf(error)}`);
    if (error?.apiDetail) console.error(`REVIEWED_MIGRATION_API:${error.apiDetail}`);
    if (!classified) {
      // Diagnostics only: the classified line above stays the contract. The
      // detail line carries the error class and wording with digits and
      // punctuation stripped, plus the transport cause code when present, so
      // an unclassified failure names itself without leaking values.
      const scrub = value => String(value ?? '').replace(/[^a-zA-Z_ ]/g, '_').replace(/\s+/g, '_').slice(0, 120);
      console.error(`REVIEWED_MIGRATION_DETAIL:${scrub(error?.name || 'Error')}:${scrub(error?.message || error)}:cause_${scrub(error?.cause?.code || error?.cause?.name || 'none')}`);
    }
  });
}










