# Reviewed stabilization schema release (PR 2912)

The existing `supabase-migrations.yml` workflow has one bounded apply scope,
`reviewed-2912`. Its manual `audit-all` mode remains read-only. It cannot apply
unreviewed future migration files or replay the five already-applied manufacturing
and authored-publication migrations.

| Canonical version | Migration | Exact source SHA-256 |
| --- | --- | --- |
| 20261129081500 | reconcile_barber_catalog_total_cost | dd32d26e2ca3204808b1c0a6b54fe1bdf2fef84432c4595dc67aee441a9154ac |
| 20261129131432 | isolate_website_published_snapshots | dc59036ffa582948de2b6963407e176e6fb3463eda367d10277c4e01d24e12dd |

The runner requires production project `cuxzzpsyufcewtmicszk`, a checkout matching
current main, and successful latest exact-source CI including `CI Required Gate`.
It uses pinned Supabase CLI 2.81.3 to fetch authoritative applied history into a
private temporary workdir, adds only missing reviewed canonical files, and requires
the dry run to contain exactly that set. No `--include-all`, history repair,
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
