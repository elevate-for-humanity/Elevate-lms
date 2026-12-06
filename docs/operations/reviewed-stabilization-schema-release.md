# Reviewed stabilization schema release (PR 2912)

The existing `supabase-migrations.yml` workflow has one bounded apply scope,
`reviewed-2912`. Its manual `audit-all` mode remains read-only. It cannot apply
unreviewed future migration files or replay the five already-applied manufacturing
and authored-publication migrations.

| Canonical version | Migration | Exact source SHA-256 |
| --- | --- | --- |
| 20261129081500 | reconcile_barber_catalog_total_cost | dd32d26e2ca3204808b1c0a6b54fe1bdf2fef84432c4595dc67aee441a9154ac |
| 20261129131432 | isolate_website_published_snapshots | d9d5d751f94497e7a8ea46b62eca7dc231cc487bf6fff78cd34a66038f6efcda |

The runner requires production project `cuxzzpsyufcewtmicszk`, a checkout matching
current main, and successful latest exact-source CI including `CI Required Gate`.
It uses pinned Supabase CLI 2.81.3 to fetch authoritative applied history into a
private temporary workdir, adds only missing reviewed canonical files, and requires
the dry run to contain exactly that set. `--include-all` is used only when canonical pending versions precede applied history,
in the disposable directory containing official fetched history plus exactly the
two reviewed missing SQL files. The dry run must still list exactly that pending
set, and the directory contents and checksums are rechecked before apply. No history repair,
seed, role push, rollback, or unrelated SQL is allowed. Temporary history is deleted
without logging or uploading SQL contents. Already-applied canonical versions are
never replayed; same-name migrations recorded under other versions stop explicitly.

`release-approved-google-web.yml` now waits for CI and a cleared existing release
hold, calls the same production-environment migration workflow, and then dispatches
the existing service releases. Normal traffic-activation CLI calls independently
require its successful `schema / supabase-migrations` job for the exact candidate
source. They accept that job while its controller is still running, avoiding a
circular dependency, and briefly wait for pending schema rather than racing direct
push releases. Verified old source lacking both snapshot feature and migration keeps
its rollback/recovery path. Authorization failures never count as feature absence.

After apply, the runner verifies canonical ledger entries, private table/RPC
permissions, RLS, the invoker RPC, revision compatibility, every published website's
snapshot coverage, and absence of the specific Barber price inconsistency. Workflow
success is schema evidence, not proof that application deployment or user acceptance
has completed. Environment approvals, valid existing credentials, trusted-main CI,
and downstream rollout/health/acceptance checks remain required.

The old Publish and revision-restore handlers both write the publication flag; a
trigger cannot safely infer which intent they represent. After the locked backfill,
the guard rejects legacy publication-state writes until the updated server is live.
Draft saves remain available. The service-only atomic RPC supplies an internal,
transaction-local row marker only around explicit Publish/Unpublish, then restores
it. The guard independently rejects untrusted database roles, even with a forged
marker. Draft Restore omits the publication flag. Readback verifies the exact
installed guard and RPC bodies as well as both enabled guard triggers. An older
application rollback cannot publish until a snapshot-aware writer is restored.

Hosted QA's forward reconciliation is not claimed applied: two provider calls
stalled and were stopped; ledger/activity readback found neither an applied forward
migration nor an active operation. The unapplied, identity-guarded QA forward SQL
contains the same final guard/RPC. Do not retry blindly or rewrite the original QA
alias. No production migration or traffic switch was performed in this session.

## Verified release follow-up

PR #2912 merged as `3a0db61c819eccc6a776391c92f9e586b7892e0f` while
the final follow-up was being prepared. The follow-up is based on that main commit
and preserves its bounded Auth pagination repair. Production readback still found
neither reviewed migration applied; no applied production migration is rewritten.

The standalone migration test now uses only Node built-ins. Before production
apply, the same protected main-only job runs
`verify-reviewed-publication-qa.mjs`. It pins the exact QA forward SQL and isolated
project, checks trusted current-main CI before any request, reconciles the official
ledger, and applies at most one missing migration through Supabase's
[migration API](https://supabase.com/docs/reference/api/v1-apply-a-migration).
Read-only [query API](https://supabase.com/docs/reference/api/v1-run-a-query)
receipts must verify exact function bodies, enabled guards, RLS/ACL, required actors
and complete snapshot coverage. Uncertain responses stop without retry. Production
apply requires that QA step's success; audit-only runs cannot invoke it.

The new production migration also replaces the already-deployed atomic generation
function: existing-site generation/import omits publication fields, new inserts
remain private, and authored private imports retain their real interview state.
Wallet debit, ledger and revision writes remain atomic. Customer Save/import/restore
records authorship, so incomplete-interview drafts stay visible and cannot be
implicitly reused. Recovery checks tenant restrictions before owner claims. Staff
provisioning confirms exact organization access and real editor entitlement;
unclaimed owners remain pending rather than being reported active.

Isolated QA intake/completion parity was applied as official ledger version
`20261129172827`, without changing student records or inventing progress. Schema
preflight now checks the actual payload fields before browser provisioning. Desktop
tests use the canonical saved-application receipt and hydrated/streamed dashboard.
Other corrections retain exact-run cleanup ownership, original-resolution shop
photos within 102,400 bytes each, and real CDP errors for active sessions.

Local follow-up checkpoints passed Marketing/LMS/Admin typechecks (12/9/6 groups),
116 focused application/image tests, 158 related feature tests, 19 database tests,
43 hosted website contracts and 44 release/cleanup/CDP contracts. Suites overlap;
counts are not additive. Fresh exact-head CI and the actual native QA/schema/release
jobs remain required. No serving-SHA change is inferred from source checks.

CLI 2.81.3 enforces chronological insertion by default. Its official
[`FindPendingMigrations`](https://github.com/supabase/cli/blob/v2.81.3/pkg/migration/apply.go)
returns `ErrMissingRemote` for older pending files;
[`GetPendingMigrations`](https://github.com/supabase/cli/blob/v2.81.3/internal/migration/up/up.go)
allows those exact gaps with `--include-all`. Production already contains
`20261129210222`, later than both reviewed canonical versions. The bounded flag
permits those versions without renaming them or changing existing ledger rows.
It is never run against the repository migration directory.

### Legacy paid cart delivery review

A verified QuickBooks payment can put an older Store cart in `paid_review`.
The Store Admin order notes identify a missing delivery address, unknown tracked
stock, or both. The buyer sees payment received. The order retains its complete
cart snapshot while delivery is on hold.

Confirm the address with the buyer and record it on the specific held order
using the existing `address`, `city`, `state`, and `zip_code` shipping fields.
When the hold concerns tracked stock, verify the real count before correcting
the affected catalog product. Coordinate any shortage or refund through the
existing merchant process. The fulfillment worker retries the original paid
invoice and delivers the mixed order atomically once its requirements are met.

If the existing job has already exhausted retries, an authorized operator may
requeue that same failed job after correcting the source records. Bind the
order UUID as `$1` and the invoice UUID as `$2` in the approved database
client. Confirm the returned job ID before checking the next worker receipt.

```sql
UPDATE public.billing_fulfillment_jobs AS job
SET status = 'pending', attempts = 0, last_error = NULL, updated_at = now()
FROM public.billing_invoices AS invoice, public.store_orders AS sale
WHERE sale.id = $1 AND invoice.id = $2
  AND sale.status = 'paid_review' AND sale.billing_provider = 'quickbooks'
  AND invoice.provider = 'quickbooks' AND invoice.status = 'paid'
  AND invoice.provider_invoice_id = sale.provider_invoice_id
  AND invoice.fulfillment_type = 'store_order'
  AND invoice.fulfillment_payload->>'store_order_id' = sale.id::text
  AND job.billing_invoice_id = invoice.id AND job.fulfillment_type = 'store_order'
  AND job.status = 'failed' AND job.attempts >= 5
RETURNING job.id;
```

Verify the same order is paid, the original job is completed, and the stock and
purchased access reflect exactly one delivery.
