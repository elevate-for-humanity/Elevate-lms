# Database Migration Audit and Repair Set

## Snapshot

| Measure | Count |
|---|---:|
| Live public base tables | 1,852 |
| Live public views | 67 |
| Repo migration files | 1,620 |
| Distinct tables recorded in repo inventory | 2,002 |
| Ledger rows (reported live count) | 1,638 |
| Missing objects | 143: 45 pending / 98 ledger-drift |
| Dropped-by-migration objects still live | 75 |
| Live-only objects from the prior probe | 15 |
| Repo-side same-migration RLS gaps | 45 |

The 15 live-only objects are: `application_access_logs`, `apprentice_hour_reconciliation_log`, `dropship_fulfillments`, `enterprise_licenses`, `individual_licenses`, `paypal_payment_reconciliations`, `product_images`, `product_variants`, `rapids_employer_wage_schedules`, `store_subscription_pricing`, `tax_filing_authorizations`, `tax_interview_sessions`, `tax_transmissions`, `trials`, and `tutorials`.

## Root Cause

The live migration ledger is not reliable evidence that the corresponding DDL ran: 24 affected versions are recorded while their expected tables/types are absent, and 9 affected versions have no ledger entry. One of the 33 affected source migrations, `20260723000001_paris_zora_workflow.sql`, contains nine invalid `CREATE TYPE IF NOT EXISTS` statements; PostgreSQL does not support that syntax. The repair converts the nine required enum definitions to guarded `DO` blocks. The source table definitions also contained malformed DDL that was corrected in the reconciliation file: reserved column names `current_user` and `current_time`, an `auth/users` reference typo, missing commas before table constraints, and policy/schema mismatches (`created_by` fields and applicant-note ownership).

The 143-name inventory includes three `CREATE TEMP TABLE` helpers (`_approved_host_partners`, `staff_roster_match`, and `staff_roster_seed`). They remain temporary and are dropped at transaction commit; they are not persistent public tables. The other 140 definitions are persistent public tables.

## Analysis Answers

1. Of 75 dropped-but-alive tables, **53 are referenced** in non-migration code/tests and **22 are not referenced**. The cleanup file comments out the 53 referenced drops and leaves 22 active for explicit review.
2. **None** of the recorded DROP source migration versions for these 75 tables overlap the 33 affected table-creation versions; therefore none are from the affected 24-version ledger-drift subset.
3. `supabase/migrations/pending/` contains **3 SQL files** and includes `20260716000001_ai_engineering_studio.sql`.
4. **1 of the 33 affected migrations** contains invalid `CREATE TYPE IF NOT EXISTS` syntax: `20260723000001_paris_zora_workflow.sql` (nine occurrences). An additional occurrence exists in `20260220200000_exam_sessions.sql`, outside the affected 33-version set.
5. Yes. `scripts/run-migrations.sh` contains a conditional insert into `supabase_migrations.schema_migrations` for its admissions-guard migration. `scripts/supabase/reviewed-cli-ordering.integration.mjs` contains a test fixture insert; `scripts/db/runMigrations.js` is retired and exits without writing.

## Repair Files

- `supabase/migrations/20261222000010_reconcile_missing_tables.sql` creates all 143 inventoried names exactly once, places required enum definitions before tables, includes 140 indexes, RLS enablement for 87 tables, and 152 guarded final policy definitions. The three temporary helper statements retain their temporary semantics.
- `supabase/migrations/20261222000011_ledger_sync.sql` lists all 33 affected versions with `ON CONFLICT DO NOTHING`. This avoids guessing which exact nine are absent from the ledger; under the stated 24-present / 9-absent ledger state, only the nine absent rows will be inserted and existing rows remain unchanged.
- `supabase/migrations/20261222000012_legacy_cleanup.sql` contains 22 active `DROP TABLE IF EXISTS ... CASCADE` statements and 53 commented drops with their first code path. Review and backup confirmation are required before applying it.

## Validation and Application Order

`pglast` parsed all three generated SQL files statement by statement with **0 parse errors**. The reconciliation file contains 143 table-like CREATE statements, each target name exactly once; all nine inner type statements parse; every index uses `IF NOT EXISTS`; all 152 policies have a preceding `DROP POLICY IF EXISTS`. A policy-reference check found no unqualified policy column absent from its reconstructed table definition.

Recommended order:

1. Review and apply `20261222000010_reconcile_missing_tables.sql`.
2. Apply `20261222000011_ledger_sync.sql` after confirming the stated ledger counts; its conflict handling preserves existing rows.
3. Review the 22 active cleanup drops, confirm backups and ownership, then apply `20261222000012_legacy_cleanup.sql` only after approval.

No migration was executed against the live database. The exact identity of the nine absent ledger versions was not available in the repo-side inputs; the sync uses all 33 affected versions idempotently so it inserts only versions absent at application time.
