# Production migration reconciliation — December 8, 2026

Production project: `cuxzzpsyufcewtmicszk`. No migration was reapplied and no database history row was modified during this reconciliation.

| Repository migration | Installed production version | Action |
|---|---|---|
| `20261208121534_video_watch_evidence_rollup_safe.sql` | `20261208121534` | Retrieved installed SQL and function definition; replace defective `20261207170000_video_progress_rollup.sql` with a comment-only retired source marker; preserve the filename while removing every executable statement. |
| `20261208120436_protect_instructor_curriculum_signature_receipts.sql` | `20261208120436` | Exact installed SQL; replace differently numbered `20261203203200` file to avoid duplicate policy creation. |

The video trigger validates lesson/course, learner identity, tenant and exactly one eligible enrollment. It caps watch evidence at 99%, writes `completed=false` and no completion timestamp, and leaves completed or conflicting canonical progress unchanged. It is private with client EXECUTE revoked. Instructor receipt policies are restrictive for INSERT, UPDATE and DELETE; existing receipts are preserved.

## Evidence and tests

Installed SQL was retrieved from `supabase_migrations.schema_migrations.statements`; live catalogs independently confirmed the trigger, function, client EXECUTE revocation and three restrictive instructor policies. Repository SQL matches the stored statements, including their applied version IDs. Isolated PostgreSQL tests execute the corrected SQL; the old tests that inferred lesson completion from video completion are replaced by assertions that watch evidence cannot bypass assessment or instructor approval.

## Remaining migrations

`migration-reconciliation-20261208.json` lists every unresolved local file individually. These are history discrepancies, not proof that schema is missing. Matching version/name entries are also not a checksum or schema certification. Do not bulk apply, renumber other files or mark them applied from this inventory. Compare stored statements and actual catalog objects for each item before deciding.

## Workbook acceptance

Production workbook navigation reached the learner sign-in page. No authorized learner session was available. Desktop Chrome save/sign-out/sign-in/readback remains pending. Native Android Chrome and iPhone Safari are unavailable in this connected browser. Existing Playwright Android/Chromium and iPhone/WebKit coverage is emulation, not physical-device verification. No student answers, completion flags, assessment results or instructor approvals were changed.

## Admin/learner browser investigation

The current administrator account successfully opened Admin. Direct workbook navigation under its unenrolled account rendered 404. The audited read-only preview of an enrolled bookkeeping learner opened the canonical workbook with all 18 chapters; answer inputs and saving remained disabled as required for preview. This proves route/content availability in preview, not authenticated learner save/reopen persistence. 149 focused workbook/access/routing tests passed. Desktop learner persistence and native Android/iPhone persistence remain unverified.

The hosted migration audit rejected deletion of the old video migration filename. The retired comment-only source marker preserves that filename without restoring unsafe SQL, changing the audit gate, reapplying a migration or modifying production history.
